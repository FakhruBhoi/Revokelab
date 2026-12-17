"""FastAPI application for the local RevokeLab controller."""

from __future__ import annotations

import asyncio
import logging
import secrets
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import select

from . import __version__, config
from .database import SessionLocal, init_db
from .models import AuditCertificate, ExperimentEvent, ExperimentRun, PacketLog
from .runner import ExperimentRunner
from .schemas import (
    AdminVerifyRequest,
    CanaryRequest,
    HealthResponse,
    MemberStatusRequest,
    ProjectMessageRequest,
    RunExperimentRequest,
    RunExperimentResponse,
    ScheduleRevocationRequest,
    SecurityModeRequest,
)
from .supabase_adapter import CloudTargetAdapter
from .telemetry import hub
from .verdict import build_certificate

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-7s | %(name)s | %(message)s",
)
logger = logging.getLogger("revokelab.main")

adapter = CloudTargetAdapter()
runner = ExperimentRunner(adapter, hub)
run_lock = asyncio.Lock()
background_tasks: set[asyncio.Task] = set()

# In-memory scheduled revocation state used by the dashboard timer card.
schedule_state: dict[str, Any] = {
    "active": False,
    "user_email": None,
    "deadline": None,
    "delay_seconds": None,
    "task": None,
}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await init_db()
    missing = config.missing_settings()
    if missing:
        logger.warning("Missing Supabase settings in %s: %s", config.ENV_PATH, missing)
    else:
        try:
            recovery = await asyncio.wait_for(adapter.startup_recovery(), timeout=25)
            logger.info(
                "Startup recovery: %s member row(s) reset, %s user(s) unbanned",
                recovery.get("members_restored"),
                len(recovery.get("unbanned") or []),
            )
        except Exception as error:  # noqa: BLE001 - the API must still start
            logger.warning("Startup cloud recovery skipped: %s", error)
    logger.info("RevokeLab controller ready on http://127.0.0.1:8000")
    yield
    logger.info("RevokeLab controller shutting down")


app = FastAPI(
    title="RevokeLab Local Controller",
    description=(
        "Local controller that verifies Supabase revocation enforcement on the "
        "cloud target and streams the Backend X-Ray over WebSocket."
    ),
    version=__version__,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


# --------------------------------------------------------------------- helpers
def _serialize_run(run: ExperimentRun, *, detail: bool = False) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "id": run.id,
        "mode": run.mode,
        "status": run.status,
        "verdict": run.verdict,
        "security_mode": run.security_mode,
        "cutoff_seconds": run.cutoff_seconds,
        "concurrency": run.concurrency,
        "project_id": run.project_id,
        "target_email": run.target_email,
        "control_email": run.control_email,
        "canary_code": run.canary_code,
        "total_delta_ms": run.total_delta_ms,
        "latency_breakdown": run.latency_breakdown or {},
        "notifications": run.notifications or [],
        "error": run.error,
        "started_at": run.started_at.isoformat() if run.started_at else None,
        "finished_at": run.finished_at.isoformat() if run.finished_at else None,
    }
    if detail:
        payload["report"] = run.report or {}
    return payload


async def _cloud_health_safe(timeout: float = 15.0) -> dict[str, Any]:
    try:
        return await asyncio.wait_for(adapter.get_cloud_health(), timeout=timeout)
    except asyncio.TimeoutError:
        return {
            "connected": False,
            "enforcement_mode": None,
            "project_id": None,
            "latency_ms": timeout * 1000,
            "error": "Cloud health check timed out",
        }


async def _execute_experiment(experiment_id: int, observation: float | None) -> None:
    async with run_lock:
        await runner.execute(experiment_id, observation_seconds=observation)


# ---------------------------------------------------------------------- routes
@app.get("/api/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    cloud = await _cloud_health_safe()
    return HealthResponse(
        status="ok",
        service="RevokeLab Local Controller",
        version=__version__,
        credentials_configured=config.credentials_configured(),
        database=str(config.DB_PATH),
        telemetry_clients=hub.client_count,
        cloud=cloud,
    )


@app.get("/api/cloud/security-mode")
async def read_security_mode() -> dict[str, Any]:
    return await adapter.get_security_mode()


@app.post("/api/cloud/security-mode")
async def set_security_mode(payload: SecurityModeRequest) -> dict[str, Any]:
    try:
        result = await adapter.set_security_mode(payload.mode)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except Exception as error:  # noqa: BLE001 - surfaced to the operator
        raise HTTPException(
            status_code=502, detail=f"Could not update cloud security mode: {error}"
        ) from error
    await hub.broadcast(
        {
            "event_type": "state_transition",
            "experiment_id": None,
            "state": "CHAOS_SWITCH",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "message": f"Cloud enforcement mode set to {result['mode']}",
            "data": result,
        }
    )
    return result


@app.post(
    "/api/experiments/run",
    response_model=RunExperimentResponse,
    status_code=202,
)
async def run_experiment(payload: RunExperimentRequest) -> RunExperimentResponse:
    if payload.security_mode:
        try:
            await adapter.set_security_mode(payload.security_mode)
        except Exception as error:  # noqa: BLE001 - surfaced to the operator
            raise HTTPException(
                status_code=502,
                detail=f"Could not set security mode first: {error}",
            ) from error

    observation = payload.observation_seconds
    async with SessionLocal() as session:
        run = ExperimentRun(
            mode=payload.mode,
            status="queued",
            cutoff_seconds=payload.cutoff_seconds,
            concurrency=payload.concurrency,
            target_email=config.TARGET_EMAIL,
            control_email=config.CONTROL_EMAIL,
            started_at=datetime.now(timezone.utc),
            latency_breakdown={},
            notifications=[],
            report={},
        )
        session.add(run)
        await session.commit()
        await session.refresh(run)
        experiment_id = run.id

    task = asyncio.create_task(_execute_experiment(experiment_id, observation))
    background_tasks.add(task)
    task.add_done_callback(background_tasks.discard)

    return RunExperimentResponse(
        experiment_id=experiment_id,
        status="queued",
        mode=payload.mode,
        cutoff_seconds=payload.cutoff_seconds,
        concurrency=payload.concurrency,
        message=(
            "Experiment queued. Follow /ws/admin/telemetry for live packets "
            "and the verdict."
        ),
    )


@app.get("/api/experiments")
async def list_experiments(limit: int = 50) -> dict[str, Any]:
    limit = max(1, min(200, limit))
    async with SessionLocal() as session:
        result = await session.execute(
            select(ExperimentRun)
            .order_by(ExperimentRun.id.desc())
            .limit(limit)
        )
        runs = result.scalars().all()
    return {
        "count": len(runs),
        "experiments": [_serialize_run(run) for run in runs],
    }


@app.get("/api/experiments/{experiment_id}")
async def get_experiment(experiment_id: int) -> dict[str, Any]:
    async with SessionLocal() as session:
        run = await session.get(ExperimentRun, experiment_id)
        if run is None:
            raise HTTPException(status_code=404, detail="Experiment not found")
        events_result = await session.execute(
            select(ExperimentEvent)
            .where(ExperimentEvent.experiment_id == experiment_id)
            .order_by(ExperimentEvent.seq.asc())
        )
        packets_result = await session.execute(
            select(PacketLog)
            .where(PacketLog.experiment_id == experiment_id)
            .order_by(PacketLog.id.asc())
        )
        events = events_result.scalars().all()
        packets = packets_result.scalars().all()

    return {
        "experiment": _serialize_run(run, detail=True),
        "report": run.report or {},
        "timeline": [
            {
                "seq": event.seq,
                "state": event.state,
                "event_type": event.event_type,
                "message": event.message,
                "data": event.payload or {},
                "created_at": event.created_at.isoformat(),
            }
            for event in events
        ],
        "packets": [
            {
                "direction": packet.direction,
                "channel": packet.channel,
                "status_code": packet.status_code,
                "summary": packet.summary,
                "payload_preview": packet.payload_preview,
                "latency_ms": packet.latency_ms,
                "created_at": packet.created_at.isoformat(),
            }
            for packet in packets
        ],
        "notifications": run.notifications or [],
        "verdict": run.verdict,
        "latency_breakdown": run.latency_breakdown or {},
    }


@app.get("/api/experiments/{experiment_id}/certificate")
async def get_certificate(experiment_id: int) -> JSONResponse:
    async with SessionLocal() as session:
        run = await session.get(ExperimentRun, experiment_id)
        if run is None:
            raise HTTPException(status_code=404, detail="Experiment not found")
        if run.status != "completed":
            raise HTTPException(
                status_code=409,
                detail=f"Experiment is {run.status}; no certificate yet",
            )
        result = await session.execute(
            select(AuditCertificate).where(
                AuditCertificate.experiment_id == experiment_id
            )
        )
        certificate = result.scalar_one_or_none()
        if certificate is None:
            payload = build_certificate(run.report or {})
            certificate = AuditCertificate(
                experiment_id=experiment_id,
                certificate_id=payload["certificate_id"],
                issued_at=datetime.now(timezone.utc),
                payload=payload,
            )
            session.add(certificate)
            await session.commit()
        content = certificate.payload

    filename = f"revokelab_certificate_exp{experiment_id}.json"
    return JSONResponse(
        content=content,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.post("/api/auth/verify-admin")
async def verify_admin(payload: AdminVerifyRequest) -> dict[str, Any]:
    """Verify a Supabase session against the live admin membership row."""
    try:
        result = await adapter.verify_admin_membership(payload.access_token)
    except ValueError as error:
        raise HTTPException(status_code=401, detail=str(error)) from error
    except Exception as error:  # noqa: BLE001 - surfaced to the operator
        raise HTTPException(
            status_code=502, detail=f"Could not verify administrator membership: {error}"
        ) from error
    if result.get("role") != "admin" or result.get("status") != "active":
        raise HTTPException(
            status_code=403,
            detail="Access Denied: Account does not have Administrator privileges.",
        )
    return result


@app.get("/api/admin/subjects")
async def admin_subjects() -> dict[str, Any]:
    """Live membership state for the local admin dashboard."""
    try:
        return await adapter.list_subjects()
    except Exception as error:  # noqa: BLE001 - surfaced to the operator
        raise HTTPException(
            status_code=502, detail=f"Could not read subject state: {error}"
        ) from error


@app.post("/api/admin/subjects/{subject}/{action}")
async def admin_subject_action(subject: str, action: str) -> dict[str, Any]:
    """Directly revoke or restore Alice or Bob on the local demo cloud."""
    if action not in ("revoke", "restore"):
        raise HTTPException(
            status_code=422, detail="Action must be revoke or restore"
        )
    status = "revoked" if action == "revoke" else "active"
    try:
        result = await adapter.set_subject_status(subject, status)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except Exception as error:  # noqa: BLE001 - surfaced to the operator
        raise HTTPException(
            status_code=502, detail=f"Could not {action} the subject: {error}"
        ) from error

    await hub.broadcast(
        {
            "event_type": "state_transition",
            "experiment_id": None,
            "state": "ADMIN_SUBJECT_ACTION",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "message": f"{subject.title()} membership set to {status}",
            "data": result,
        }
    )
    return result


@app.post("/api/cloud/member-status")
async def set_member_status(payload: MemberStatusRequest) -> dict[str, Any]:
    """Bulletproof service-role revoke or restore for an employee email."""
    try:
        result = await adapter.set_member_status(
            payload.user_email.strip().lower(), payload.status
        )
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except Exception as error:  # noqa: BLE001 - surfaced to the operator
        raise HTTPException(
            status_code=502, detail=f"Could not set member status: {error}"
        ) from error

    event = "access_revoked" if payload.status == "revoked" else "access_restored"
    await adapter.broadcast_control(
        event,
        {
            "user_email": result["user_email"],
            "status": result["status"],
            "revoked_at": result.get("revoked_at"),
            "project_id": result.get("project_id"),
        },
    )
    await hub.broadcast(
        {
            "event_type": "state_transition",
            "experiment_id": None,
            "state": "MEMBER_STATUS",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "message": f"{result['user_email']} membership set to {result['status']}",
            "data": result,
        }
    )
    return result


async def _run_scheduled_revocation(user_email: str, delay_seconds: float) -> None:
    deadline_dt = datetime.now(timezone.utc) + timedelta(seconds=delay_seconds)
    deadline = deadline_dt.isoformat()
    try:
        while True:
            remaining = (deadline_dt - datetime.now(timezone.utc)).total_seconds()
            if remaining <= 0:
                break
            await hub.broadcast(
                {
                    "event_type": "scheduled_revocation_tick",
                    "experiment_id": None,
                    "state": "SCHEDULED_REVOCATION",
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                    "message": f"Scheduled revocation for {user_email}",
                    "data": {
                        "user_email": user_email,
                        "deadline": deadline,
                        "delay_seconds": delay_seconds,
                        "remaining_seconds": round(remaining, 2),
                    },
                }
            )
            await asyncio.sleep(min(1.0, max(0.05, remaining)))

        result = await adapter.set_member_status(user_email, "revoked")
        await adapter.broadcast_control(
            "access_revoked",
            {
                "user_email": result["user_email"],
                "status": "revoked",
                "revoked_at": result.get("revoked_at"),
                "project_id": result.get("project_id"),
                "source": "scheduled",
            },
        )
        await hub.broadcast(
            {
                "event_type": "state_transition",
                "experiment_id": None,
                "state": "SCHEDULED_REVOCATION_FIRED",
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "message": f"Scheduled revocation fired for {result['user_email']}",
                "data": {**result, "source": "scheduled"},
            }
        )
    except asyncio.CancelledError:
        await hub.broadcast(
            {
                "event_type": "scheduled_revocation_tick",
                "experiment_id": None,
                "state": "SCHEDULED_REVOCATION_CANCELLED",
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "message": f"Scheduled revocation cancelled for {user_email}",
                "data": {"user_email": user_email, "cancelled": True},
            }
        )
        raise
    except Exception as error:  # noqa: BLE001 - surfaced over telemetry
        logger.warning("Scheduled revocation failed: %s", error)
        await hub.broadcast(
            {
                "event_type": "state_transition",
                "experiment_id": None,
                "state": "SCHEDULED_REVOCATION_FAILED",
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "message": f"Scheduled revocation failed: {error}",
                "data": {"user_email": user_email, "error": str(error)},
            }
        )
    finally:
        current = schedule_state.get("task")
        if current is asyncio.current_task():
            schedule_state.update(
                {
                    "active": False,
                    "user_email": None,
                    "deadline": None,
                    "delay_seconds": None,
                    "task": None,
                }
            )


@app.get("/api/cloud/schedule-revocation")
async def read_schedule_revocation() -> dict[str, Any]:
    if not schedule_state["active"]:
        return {"active": False}
    deadline = datetime.fromisoformat(schedule_state["deadline"])
    remaining = max(
        0.0, (deadline - datetime.now(timezone.utc)).total_seconds()
    )
    return {
        "active": True,
        "user_email": schedule_state["user_email"],
        "deadline": schedule_state["deadline"],
        "delay_seconds": schedule_state["delay_seconds"],
        "remaining_seconds": round(remaining, 2),
    }


@app.post("/api/cloud/schedule-revocation", status_code=202)
async def schedule_revocation(
    payload: ScheduleRevocationRequest,
) -> dict[str, Any]:
    previous = schedule_state.get("task")
    if previous and not previous.done():
        previous.cancel()
        try:
            await previous
        except (asyncio.CancelledError, Exception):  # noqa: B014
            pass

    user_email = payload.user_email.strip().lower()
    deadline_dt = datetime.now(timezone.utc) + timedelta(
        seconds=payload.delay_seconds
    )
    task = asyncio.create_task(
        _run_scheduled_revocation(user_email, payload.delay_seconds)
    )
    background_tasks.add(task)
    task.add_done_callback(background_tasks.discard)
    schedule_state.update(
        {
            "active": True,
            "user_email": user_email,
            "deadline": deadline_dt.isoformat(),
            "delay_seconds": payload.delay_seconds,
            "task": task,
        }
    )
    result = {
        "active": True,
        "user_email": user_email,
        "deadline": deadline_dt.isoformat(),
        "delay_seconds": payload.delay_seconds,
        "remaining_seconds": payload.delay_seconds,
    }
    await hub.broadcast(
        {
            "event_type": "scheduled_revocation_tick",
            "experiment_id": None,
            "state": "SCHEDULED_REVOCATION",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "message": f"Scheduled revocation armed for {user_email}",
            "data": result,
        }
    )
    return result


@app.delete("/api/cloud/schedule-revocation")
async def cancel_schedule_revocation() -> dict[str, Any]:
    task = schedule_state.get("task")
    user_email = schedule_state.get("user_email")
    schedule_state.update(
        {
            "active": False,
            "user_email": None,
            "deadline": None,
            "delay_seconds": None,
            "task": None,
        }
    )
    if task and not task.done():
        task.cancel()
        try:
            await task
        except (asyncio.CancelledError, Exception):  # noqa: B014
            pass
    await hub.broadcast(
        {
            "event_type": "scheduled_revocation_tick",
            "experiment_id": None,
            "state": "SCHEDULED_REVOCATION_CANCELLED",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "message": "Scheduled revocation cancelled",
            "data": {"user_email": user_email, "cancelled": True},
        }
    )
    return {"active": False, "cancelled": True}


@app.post("/api/cloud/canary")
async def inject_canary(payload: CanaryRequest) -> dict[str, Any]:
    canary_code = (payload.canary_code or "").strip()
    if not canary_code:
        canary_code = (
            "CANARY-MANUAL-" + secrets.token_hex(4).upper()
        )
    try:
        project_id = await adapter.get_project_id()
        result = await adapter.inject_canary_message(project_id, canary_code)
    except Exception as error:  # noqa: BLE001 - surfaced to the operator
        raise HTTPException(
            status_code=502, detail=f"Could not inject canary: {error}"
        ) from error
    await hub.broadcast(
        {
            "event_type": "admin_notification",
            "experiment_id": None,
            "state": "CANARY_INJECTED",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "message": f"Manual canary injected: {canary_code}",
            "data": {
                "target": "project_messages",
                "text": f"Manual canary watermark injected: {canary_code}",
                "created_at": datetime.now(timezone.utc).isoformat(),
                "severity": "warning",
                "canary_code": canary_code,
            },
        }
    )
    return result


@app.get("/api/cloud/messages")
async def list_cloud_messages(limit: int = 80) -> dict[str, Any]:
    try:
        rows = await adapter.list_project_messages(limit)
    except Exception as error:  # noqa: BLE001 - surfaced to the operator
        raise HTTPException(
            status_code=502, detail=f"Could not read project messages: {error}"
        ) from error
    return {"count": len(rows), "messages": rows}


@app.post("/api/cloud/messages", status_code=201)
async def create_cloud_message(
    payload: ProjectMessageRequest,
) -> dict[str, Any]:
    try:
        row = await adapter.insert_project_message(
            payload.content.strip(),
            payload.message_code.strip() or "ADMIN_DIRECTIVE",
            (payload.sender_email or "").strip().lower() or None,
        )
    except Exception as error:  # noqa: BLE001 - surfaced to the operator
        raise HTTPException(
            status_code=502, detail=f"Could not write project message: {error}"
        ) from error
    return {"message": row}


@app.websocket("/ws/admin/telemetry")
async def telemetry_stream(websocket: WebSocket) -> None:
    await hub.connect(websocket)
    try:
        while True:
            # The client only listens; this keeps the socket open and detects
            # disconnects.
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    except Exception:  # pragma: no cover - transport level errors
        logger.debug("Telemetry socket error", exc_info=True)
    finally:
        await hub.disconnect(websocket)
