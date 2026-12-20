"""FastAPI application for the local RevokeLab controller."""

from __future__ import annotations

import asyncio
import logging
import secrets
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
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
    ReportAttemptRequest,
    RunExperimentRequest,
    RunExperimentResponse,
    ScheduleRevocationRequest,
    SecurityModeRequest,
    SimulateAttackRequest,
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


# ---------------------------------------------------------------------------
# Real-time Post-Revocation & Brute-Force Threat Monitor
# ---------------------------------------------------------------------------

ALERT_WINDOW_SECONDS = 30
BRUTE_FORCE_THRESHOLD = 5
_attempt_windows: dict[str, list[datetime]] = defaultdict(list)
_alert_fallback: deque[dict[str, Any]] = deque(maxlen=100)


def _known_employee_emails() -> set[str]:
    emails = {"alice@revokelab.test", "bob@revokelab.test"}
    for candidate in (
        getattr(config, "ALICE_EMAIL", None),
        getattr(config, "BOB_EMAIL", None),
    ):
        if isinstance(candidate, str) and candidate.strip():
            emails.add(candidate.strip().lower())
    return emails


def _extract_client_ip(request: Request | None, explicit_ip: str | None) -> str:
    if explicit_ip and explicit_ip.strip():
        return explicit_ip.strip()
    if request is not None:
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            return forwarded.split(",")[0].strip()
        if request.client and request.client.host:
            return request.client.host
    return "127.0.0.1"


async def record_and_broadcast_alert(
    user_email: str,
    endpoint: str,
    status_code: int = 403,
    request_ip: str | None = None,
    location: str | None = None,
    actor_type: str | None = None,
    request: Request | None = None,
) -> dict[str, Any]:
    """Track blocked access attempts in a 30s sliding window, persist, and broadcast."""
    now = datetime.now(timezone.utc)
    normalized_email = (user_email or "unknown@external-probe.io").strip().lower()
    resolved_ip = _extract_client_ip(request, request_ip)

    is_employee = (
        actor_type == "EMPLOYEE"
        or normalized_email in _known_employee_emails()
    )
    resolved_actor = actor_type or ("EMPLOYEE" if is_employee else "EXTERNAL")
    resolved_location = (
        location
        or (
            "Internal Workspace (Local)"
            if resolved_actor == "EMPLOYEE"
            else "Unknown External Origin"
        )
    )

    source_key = normalized_email or resolved_ip
    cutoff = now - timedelta(seconds=ALERT_WINDOW_SECONDS)
    window = [ts for ts in _attempt_windows[source_key] if ts >= cutoff]
    window.append(now)
    _attempt_windows[source_key] = window
    attempt_count = len(window)

    if attempt_count >= BRUTE_FORCE_THRESHOLD:
        event_type = "BRUTE_FORCE_DETECTED"
        severity = "CRITICAL"
    else:
        event_type = "POST_REVOKE_ACCESS"
        severity = "MEDIUM" if status_code == 401 else "HIGH"

    iso_now = now.isoformat()
    db_row = {
        "user_email": normalized_email,
        "event_type": event_type,
        "endpoint": endpoint.strip(),
        "status_code": int(status_code),
        "attempt_count": attempt_count,
        "severity": severity,
        "actor_type": resolved_actor,
        "ip_address": resolved_ip,
        "location": resolved_location,
        "created_at": iso_now,
    }

    stored_row = db_row
    try:
        stored_row = await adapter.insert_security_alert(db_row)
    except Exception as error:  # noqa: BLE001 - fallback keeps live monitor resilient
        logger.warning("Supabase security_alerts insert failed, using memory fallback: %s", error)
    _alert_fallback.appendleft(stored_row)

    payload = {
        "type": "SECURITY_ALERT",
        "id": stored_row.get("id"),
        "alert_type": event_type,
        "actor_type": resolved_actor,
        "user_email": normalized_email,
        "ip_address": resolved_ip,
        "location": resolved_location,
        "endpoint": endpoint.strip(),
        "status_code": int(status_code),
        "attempt_count": attempt_count,
        "severity": severity,
        "timestamp": stored_row.get("created_at") or iso_now,
    }
    await hub.broadcast(payload)
    return payload


@app.get("/api/admin/alerts")
async def list_admin_alerts(limit: int = 20) -> dict[str, Any]:
    capped = max(1, min(limit, 100))
    try:
        rows = await adapter.list_security_alerts(capped)
        return {"count": len(rows), "alerts": rows}
    except Exception as error:  # noqa: BLE001 - fallback to in-memory buffer
        logger.warning("Supabase security_alerts read failed, serving fallback: %s", error)
        rows = list(_alert_fallback)[:capped]
        return {"count": len(rows), "alerts": rows}


@app.get("/api/admin/alerts/export")
async def export_admin_alerts(limit: int = 100) -> dict[str, Any]:
    capped = max(1, min(limit, 100))
    try:
        rows = await adapter.list_security_alerts(capped)
    except Exception as error:  # noqa: BLE001 - fallback to in-memory buffer
        logger.warning("Supabase security_alerts export failed, serving fallback: %s", error)
        rows = list(_alert_fallback)[:capped]
    return {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "count": len(rows),
        "alerts": rows,
    }


@app.post("/api/security/report-attempt")
async def report_security_attempt(
    payload: ReportAttemptRequest,
    request: Request,
) -> dict[str, Any]:
    alert = await record_and_broadcast_alert(
        user_email=payload.user_email,
        endpoint=payload.endpoint,
        status_code=payload.status_code,
        request_ip=payload.ip_address,
        location=payload.location,
        actor_type=payload.actor_type,
        request=request,
    )
    return {"recorded": True, "alert": alert}


@app.post("/api/admin/simulate-attack")
async def simulate_security_attack(
    payload: SimulateAttackRequest | None = None,
) -> dict[str, Any]:
    mode = payload.mode if payload else "external"
    emitted: list[dict[str, Any]] = []

    if mode == "employee":
        for _ in range(5):
            alert = await record_and_broadcast_alert(
                user_email="alice@revokelab.test",
                endpoint="/workspace/chat",
                status_code=403,
                request_ip="10.0.4.21",
                location="Internal Network (Revoked Tab)",
                actor_type="EMPLOYEE",
            )
            emitted.append(alert)
            await asyncio.sleep(0.25)
    else:
        for _ in range(5):
            alert = await record_and_broadcast_alert(
                user_email="unknown@external-probe.io",
                endpoint="/auth/login",
                status_code=401,
                request_ip="185.220.101.42",
                location="Frankfurt, DE",
                actor_type="EXTERNAL",
            )
            emitted.append(alert)
            await asyncio.sleep(0.25)

    return {"mode": mode, "count": len(emitted), "latest": emitted[-1]}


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
