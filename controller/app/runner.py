"""Async experiment orchestrator for standard, zombie-token and blast-radius runs."""

from __future__ import annotations

import asyncio
import json
import logging
import math
import time
from datetime import datetime, timezone
from types import SimpleNamespace
from typing import Any

from . import canary as canary_mod
from . import config
from . import verdict as verdict_mod
from .database import SessionLocal
from .models import AuditCertificate, ExperimentEvent, ExperimentRun, PacketLog
from .supabase_adapter import AuthSession, CloudTargetAdapter, Subscription
from .telemetry import TelemetryHub

logger = logging.getLogger("revokelab.runner")

TERMINAL_STATUSES = ("completed", "failed")


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_iso(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _preview(payload: Any, limit: int = 240) -> str:
    try:
        text = json.dumps(payload, default=str, ensure_ascii=False)
    except Exception:  # pragma: no cover - defensive
        text = str(payload)
    return text if len(text) <= limit else text[: limit - 3] + "..."


def _probe_dict(probe: tuple[bool, int, float, int]) -> dict[str, Any]:
    return {
        "has_access": probe[0],
        "row_count": probe[1],
        "latency_ms": probe[2],
        "http_equivalent": probe[3],
    }


def _messages_after(sub: Subscription, cutoff: str | None) -> list[dict[str, Any]]:
    cutoff_dt = _parse_iso(cutoff)
    selected: list[dict[str, Any]] = []
    for envelope in sub.messages:
        received = _parse_iso(envelope.get("received_at"))
        if cutoff_dt is None or received is None or received >= cutoff_dt:
            selected.append(envelope)
    return selected


def _percentile(values: list[float], pct: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    position = (len(ordered) - 1) * (pct / 100.0)
    lower = math.floor(position)
    upper = math.ceil(position)
    if lower == upper:
        return round(ordered[int(position)], 2)
    weight = position - lower
    return round(
        ordered[lower] + (ordered[upper] - ordered[lower]) * weight, 2
    )


class RunContext:
    """Persists the timeline and packet log, and broadcasts telemetry frames."""

    def __init__(self, run_id: int, hub: TelemetryHub) -> None:
        self.run_id = run_id
        self.hub = hub
        self.state = "QUEUED"
        self.seq = 0
        self.events: list[dict[str, Any]] = []
        self.packets: list[dict[str, Any]] = []
        self.notifications: list[dict[str, Any]] = []

    def _frame(self, event_type: str, message: str | None, **extra: Any) -> dict:
        frame: dict[str, Any] = {
            "event_type": event_type,
            "experiment_id": self.run_id,
            "state": self.state,
            "timestamp": _iso_now(),
            "message": message,
            "data": extra.pop("data", {}),
        }
        for key, value in extra.items():
            if value is not None:
                frame[key] = value
        return frame

    async def event(
        self,
        state: str,
        event_type: str,
        message: str,
        *,
        data: dict[str, Any] | None = None,
        packet: dict[str, Any] | None = None,
        latency_breakdown: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        if state:
            self.state = state
        self.seq += 1
        created_at = _iso_now()
        record = {
            "seq": self.seq,
            "state": self.state,
            "event_type": event_type,
            "message": message,
            "data": data or {},
            "created_at": created_at,
        }
        self.events.append(record)
        async with SessionLocal() as session:
            session.add(
                ExperimentEvent(
                    experiment_id=self.run_id,
                    seq=self.seq,
                    state=self.state,
                    event_type=event_type,
                    message=message,
                    payload=data or {},
                    created_at=datetime.now(timezone.utc),
                )
            )
            await session.commit()
        await self.hub.broadcast(
            self._frame(
                event_type,
                message,
                data=data or {},
                packet=packet,
                latency_breakdown=latency_breakdown,
            )
        )
        return record

    async def state_change(self, state: str, message: str, **data: Any) -> None:
        await self.event(state, "state_transition", message, data=data)

    async def packet(
        self,
        direction: str,
        channel: str,
        status_code: int | None,
        summary: str,
        payload: Any = None,
        latency_ms: float | None = None,
    ) -> dict[str, Any]:
        preview = _preview(payload) if payload is not None else ""
        record = {
            "direction": direction,
            "channel": channel,
            "status_code": status_code,
            "summary": summary,
            "payload_preview": preview,
            "latency_ms": latency_ms,
            "created_at": _iso_now(),
        }
        self.packets.append(record)
        async with SessionLocal() as session:
            session.add(
                PacketLog(
                    experiment_id=self.run_id,
                    direction=direction,
                    channel=channel,
                    status_code=status_code,
                    summary=summary,
                    payload_preview=preview,
                    latency_ms=latency_ms,
                    created_at=datetime.now(timezone.utc),
                )
            )
            await session.commit()
        await self.hub.broadcast(
            self._frame("packet_log", summary, packet=record)
        )
        return record

    async def progress(self, percent: int, label: str, **data: Any) -> None:
        await self.hub.broadcast(
            self._frame(
                "cutoff_progress",
                label,
                data={"percent": max(0, min(100, int(percent))), "label": label, **data},
            )
        )

    def _has_notification(self, kind: str, text: str) -> dict[str, Any] | None:
        for notice in self.notifications:
            if notice.get("type") == kind and notice.get("text") == text:
                return notice
        return None

    async def user_notification(self, text: str, **data: Any) -> dict[str, Any]:
        existing = self._has_notification("user_notification", text)
        if existing:
            return existing
        notice = {
            "type": "user_notification",
            "target": data.pop("target", config.TARGET_EMAIL),
            "text": text,
            "created_at": _iso_now(),
            "severity": "info",
            **data,
        }
        self.notifications.append(notice)
        await self.hub.broadcast(
            self._frame("user_notification", text, data=notice)
        )
        return notice

    async def admin_notification(
        self, text: str, severity: str = "info", **data: Any
    ) -> dict[str, Any]:
        existing = self._has_notification("admin_notification", text)
        if existing:
            return existing
        notice = {
            "type": "admin_notification",
            "target": "administrator",
            "text": text,
            "created_at": _iso_now(),
            "severity": severity,
            **data,
        }
        self.notifications.append(notice)
        await self.hub.broadcast(
            self._frame("admin_notification", text, data=notice)
        )
        return notice

    async def verdict_ready(self, payload: dict[str, Any]) -> None:
        await self.hub.broadcast(
            self._frame(
                "verdict_ready",
                f"Verdict {payload.get('verdict')}",
                data=payload,
                latency_breakdown=payload.get("latency_breakdown"),
            )
        )


async def _wait_until(
    predicate, timeout: float, interval: float = 0.05
) -> bool:
    deadline = time.perf_counter() + timeout
    while time.perf_counter() < deadline:
        if predicate():
            return True
        await asyncio.sleep(interval)
    return bool(predicate())


class ExperimentRunner:
    def __init__(self, adapter: CloudTargetAdapter, hub: TelemetryHub) -> None:
        self.adapter = adapter
        self.hub = hub

    # ------------------------------------------------------------------ entry
    async def execute(
        self, experiment_id: int, observation_seconds: float | None = None
    ) -> None:
        run = await self._load_run(experiment_id)
        if run is None:
            logger.warning("Experiment %s no longer exists", experiment_id)
            return
        ctx = RunContext(experiment_id, self.hub)
        try:
            await self._mark_running(run)
            await ctx.state_change(
                "INIT",
                f"Experiment #{run.id} ({run.mode}) started locally",
                mode=run.mode,
                cutoff_seconds=run.cutoff_seconds,
            )
            if run.mode == "standard":
                report = await self._run_standard(run, ctx, observation_seconds)
            elif run.mode == "zombie_token":
                report = await self._run_zombie_token(run, ctx, observation_seconds)
            elif run.mode == "blast_radius":
                report = await self._run_blast_radius(run, ctx, observation_seconds)
            else:
                raise ValueError(f"Unsupported experiment mode '{run.mode}'")
            await self._finalize(run, report, ctx)
        except Exception as error:  # noqa: BLE001 - reported to the operator
            logger.exception("Experiment %s failed", experiment_id)
            await self._mark_failed(run, error, ctx)

    # -------------------------------------------------------------- db helpers
    @staticmethod
    async def _load_run(experiment_id: int) -> SimpleNamespace | None:
        async with SessionLocal() as session:
            row = await session.get(ExperimentRun, experiment_id)
            if row is None:
                return None
            return SimpleNamespace(
                id=row.id,
                mode=row.mode,
                cutoff_seconds=row.cutoff_seconds,
                concurrency=row.concurrency,
                target_email=row.target_email,
                control_email=row.control_email,
            )

    @staticmethod
    async def _mark_running(run: SimpleNamespace) -> None:
        async with SessionLocal() as session:
            row = await session.get(ExperimentRun, run.id)
            if row is None:
                return
            row.status = "running"
            row.started_at = datetime.now(timezone.utc)
            await session.commit()

    async def _mark_failed(
        self, run: SimpleNamespace, error: Exception, ctx: RunContext
    ) -> None:
        message = f"{type(error).__name__}: {error}"
        try:
            await ctx.event(
                "FAILED",
                "state_transition",
                f"Experiment failed: {message}",
                data={"error": message},
            )
        except Exception:  # pragma: no cover - persistence is best effort
            logger.exception("Could not persist failure event")
        async with SessionLocal() as session:
            row = await session.get(ExperimentRun, run.id)
            if row is None:
                return
            row.status = "failed"
            row.error = message
            row.finished_at = datetime.now(timezone.utc)
            await session.commit()

    # ---------------------------------------------------------------- finalize
    async def _finalize(
        self, run: SimpleNamespace, report: dict[str, Any], ctx: RunContext
    ) -> None:
        breakdown = report.get("latency_breakdown") or {}
        certificate = verdict_mod.build_certificate(report)
        async with SessionLocal() as session:
            row = await session.get(ExperimentRun, run.id)
            if row is None:
                return
            row.status = "completed"
            row.verdict = report.get("verdict")
            row.security_mode = report.get("security_mode")
            row.project_id = (report.get("project") or {}).get("id")
            row.canary_code = report.get("canary_code")
            row.total_delta_ms = breakdown.get("total_delta_ms")
            row.latency_breakdown = breakdown
            row.notifications = report.get("notifications") or []
            row.report = report
            row.finished_at = datetime.now(timezone.utc)
            session.add(
                AuditCertificate(
                    experiment_id=run.id,
                    certificate_id=certificate["certificate_id"],
                    issued_at=datetime.now(timezone.utc),
                    payload=certificate,
                )
            )
            await session.commit()
        await ctx.verdict_ready(
            {
                "verdict": report.get("verdict"),
                "reason": report.get("reason"),
                "notifications": report.get("notifications"),
                "latency_breakdown": breakdown,
                "canary_code": report.get("canary_code"),
                "stress": report.get("stress"),
                "zombie": report.get("zombie"),
            }
        )

    # ----------------------------------------------------------------- shared
    async def _cloud_ready(self, ctx: RunContext) -> dict[str, Any]:
        health = await self.adapter.get_cloud_health()
        await ctx.packet(
            "INBOUND",
            "REST",
            200 if health.get("connected") else 503,
            "cloud_security_config.select",
            {
                "mode": health.get("enforcement_mode"),
                "project_id": health.get("project_id"),
                "error": health.get("error"),
            },
            health.get("latency_ms"),
        )
        if not health.get("connected"):
            raise RuntimeError(
                "Supabase cloud is unreachable: " + str(health.get("error"))
            )
        return health

    async def _open_sessions(
        self, ctx: RunContext, count: int = 1
    ) -> tuple[list[AuthSession], AuthSession]:
        """Authenticate Alice clones plus the Bob control session."""
        alice_sessions: list[AuthSession] = []
        for index in range(count):
            session = await self.adapter.authenticate_user(
                config.TARGET_EMAIL, config.TARGET_PASSWORD
            )
            alice_sessions.append(session)
            await ctx.packet(
                "OUTBOUND",
                "REST",
                200,
                f"auth.sign_in_with_password ({session.email}) session {index + 1}",
                {"user_id": session.user_id},
                session.latency_ms,
            )
        control = await self.adapter.authenticate_user(
            config.CONTROL_EMAIL, config.CONTROL_PASSWORD
        )
        await ctx.packet(
            "OUTBOUND",
            "REST",
            200,
            f"auth.sign_in_with_password ({control.email}) control",
            {"user_id": control.user_id},
            control.latency_ms,
        )
        return alice_sessions, control

    async def _baseline_probes(
        self,
        ctx: RunContext,
        project_id: str,
        alice_sessions: list[AuthSession],
        control: AuthSession,
    ) -> tuple[list[tuple[bool, int, float, int]], tuple[bool, int, float, int]]:
        alice_probes = []
        for index, session in enumerate(alice_sessions):
            probe = await self.adapter.probe_rest_access(session.client, project_id)
            alice_probes.append(probe)
            await ctx.packet(
                "INBOUND",
                "REST",
                probe[3],
                f"projects.select baseline (alice session {index + 1})",
                {"rows": probe[1], "has_access": probe[0]},
                probe[2],
            )
        control_probe = await self.adapter.probe_rest_access(
            control.client, project_id
        )
        await ctx.packet(
            "INBOUND",
            "REST",
            control_probe[3],
            f"projects.select baseline ({control.email})",
            {"rows": control_probe[1], "has_access": control_probe[0]},
            control_probe[2],
        )
        if not all(probe[3] == 200 for probe in alice_probes):
            raise RuntimeError(
                "Baseline REST probe failed for the target user "
                f"(codes: {[probe[3] for probe in alice_probes]})"
            )
        if control_probe[3] != 200:
            raise RuntimeError(
                "Baseline REST probe failed for the control user "
                f"({control_probe[3]})"
            )
        return alice_probes, control_probe

    async def _revoke_and_wait(
        self,
        ctx: RunContext,
        project_id: str,
        alice: AuthSession,
        alice_sub: Subscription,
    ) -> tuple[str, float, bool, float]:
        """Revoke membership, wait for the realtime notice, return timings."""
        await ctx.state_change(
            "REVOCATION_DISPATCHED",
            f"Revoking {alice.email} from the project",
        )
        dispatched_at = _iso_now()
        t0 = time.perf_counter()
        revoke = await self.adapter.revoke_membership(project_id, alice.user_id)
        db_commit_ms = revoke["latency_ms"]
        revoked_at = revoke["revoked_at"]
        await ctx.packet(
            "OUTBOUND",
            "REST",
            revoke["http_status"],
            "project_members.update status=revoked",
            {"revoked_at": revoked_at, "rows": revoke["updated_rows"]},
            db_commit_ms,
        )
        received = await _wait_until(
            lambda: bool(alice_sub.revocations),
            config.REVOCATION_NOTICE_TIMEOUT_SECONDS,
        )
        t2 = time.perf_counter()
        total_delta_ms = round((t2 - t0) * 1000.0, 2)
        notice = alice_sub.revocations[0]["payload"] if alice_sub.revocations else None
        await ctx.packet(
            "INBOUND",
            "REALTIME",
            200 if received else 408,
            "project_members UPDATE (access_revoked notice)"
            if received
            else "project_members UPDATE notice timed out (RLS hid the row)",
            notice
            or {
                "note": "Revocation committed; realtime row was not visible to the target.",
                "dispatched_at": dispatched_at,
            },
            round((t2 - t0) * 1000.0, 2),
        )
        return revoked_at, db_commit_ms, received, total_delta_ms

    async def _observe_canary(
        self,
        ctx: RunContext,
        project_id: str,
        canary_code: str,
        observation_seconds: float,
    ) -> dict[str, Any]:
        injection = await self.adapter.inject_canary_message(project_id, canary_code)
        await ctx.packet(
            "OUTBOUND",
            "REST",
            201,
            "project_messages.insert post-cutoff canary",
            {"canary_code": canary_code, "message_id": injection.get("message_id")},
            injection["latency_ms"],
        )
        elapsed = 0.0
        while elapsed < observation_seconds:
            chunk = min(0.25, observation_seconds - elapsed)
            await asyncio.sleep(chunk)
            elapsed += chunk
            await ctx.progress(
                int(elapsed / observation_seconds * 100),
                "Observation window",
                phase="observation",
            )
        return injection

    def _breakdown(
        self,
        network_ms: float,
        db_commit_ms: float,
        total_delta_ms: float,
    ) -> dict[str, float]:
        return verdict_mod.build_latency_breakdown(
            network_ms=network_ms,
            db_commit_ms=db_commit_ms,
            enforcement_ms=max(0.0, total_delta_ms - network_ms - db_commit_ms),
            total_delta_ms=total_delta_ms,
        )

    def _merge_notifications(
        self, ctx: RunContext, outcome_notifications: list[dict[str, Any]]
    ) -> list[dict[str, Any]]:
        merged = list(ctx.notifications)
        seen = {(item.get("type"), item.get("text")) for item in merged}
        for notice in outcome_notifications:
            key = (notice.get("type"), notice.get("text"))
            if key not in seen:
                merged.append(notice)
                seen.add(key)
        return merged

    async def _push_outcome_notifications(
        self, ctx: RunContext, outcome: dict[str, Any]
    ) -> None:
        for notice in outcome.get("notifications") or []:
            if notice.get("type") == "user_notification":
                await ctx.user_notification(
                    notice["text"], target=notice.get("target")
                )
            else:
                await ctx.admin_notification(
                    notice["text"], severity=notice.get("severity", "info")
                )

    async def _close_all(
        self,
        pairs: list[tuple[AuthSession, Subscription]],
        project_id: str,
        user_ids: list[str],
    ) -> None:
        for session, sub in pairs:
            await self.adapter.close_subscription(session.client, sub)
        try:
            await self.adapter.restore_state(project_id, user_ids)
        except Exception:  # pragma: no cover - best effort cleanup
            logger.exception("Could not restore cloud state")

    # --------------------------------------------------------------- standard
    async def _run_standard(
        self,
        run: SimpleNamespace,
        ctx: RunContext,
        observation_seconds: float | None,
    ) -> dict[str, Any]:
        observation = observation_seconds or config.DEFAULT_OBSERVATION_SECONDS
        health = await self._cloud_ready(ctx)
        project_id = health["project_id"]
        security_mode = health.get("enforcement_mode")
        project_name = health.get("project_name") or config.PROJECT_NAME
        await ctx.state_change(
            "SESSION_HANDSHAKE",
            f"Cloud healthy in {health.get('latency_ms')} ms (mode: {security_mode})",
        )

        alice: AuthSession | None = None
        control: AuthSession | None = None
        subs: list[tuple[AuthSession, Subscription]] = []
        try:
            alice_sessions, control = await self._open_sessions(ctx, count=1)
            alice = alice_sessions[0]
            alice_baselines, control_baseline = await self._baseline_probes(
                ctx, project_id, alice_sessions, control
            )
            alice_base = alice_baselines[0]

            alice_sub = await self.adapter.subscribe_project_stream(
                alice.client,
                project_id,
                user_id=alice.user_id,
                user_email=alice.email,
                label="alice",
            )
            control_sub = await self.adapter.subscribe_project_stream(
                control.client,
                project_id,
                user_id=control.user_id,
                user_email=control.email,
                label="bob",
            )
            subs = [(alice, alice_sub), (control, control_sub)]
            await ctx.packet(
                "INBOUND",
                "REALTIME",
                200,
                "Subscribed Alice and Bob to project_messages + membership updates",
                {
                    "alice_joined": alice_sub.joined,
                    "control_joined": control_sub.joined,
                },
                None,
            )
            await asyncio.sleep(config.REALTIME_SETTLE_SECONDS)

            revoked_at, db_commit_ms, notice_received, total_delta_ms = (
                await self._revoke_and_wait(ctx, project_id, alice, alice_sub)
            )
            user_text = verdict_mod.user_revocation_text(
                project_name, revoked_at
            )
            await ctx.user_notification(
                user_text,
                channel="REALTIME" if notice_received else "ADMIN_FALLBACK",
                revoked_at=revoked_at,
                project_id=project_id,
            )

            await ctx.state_change(
                "CUTOFF_HOLD",
                f"Holding the {run.cutoff_seconds:.2f}s cutoff window",
            )
            steps = 10
            for step in range(steps + 1):
                await ctx.progress(
                    int(step / steps * 100), "Cutoff hold", phase="cutoff"
                )
                if step < steps:
                    await asyncio.sleep(run.cutoff_seconds / steps)

            canary_code = canary_mod.generate_canary(run.id)
            await ctx.state_change(
                "CANARY_PROBE",
                f"Injecting {canary_code} and observing {observation:.2f}s",
            )
            await self._observe_canary(
                ctx, project_id, canary_code, observation
            )

            alice_probe = await self.adapter.probe_rest_access(
                alice.client, project_id
            )
            control_probe = await self.adapter.probe_rest_access(
                control.client, project_id
            )
            await ctx.packet(
                "INBOUND",
                "REST",
                alice_probe[3],
                "projects.select post-cutoff (alice)",
                {"rows": alice_probe[1], "has_access": alice_probe[0]},
                alice_probe[2],
            )
            await ctx.packet(
                "INBOUND",
                "REST",
                control_probe[3],
                "projects.select post-cutoff (bob control)",
                {"rows": control_probe[1], "has_access": control_probe[0]},
                control_probe[2],
            )

            alice_messages = _messages_after(alice_sub, revoked_at)
            control_messages = _messages_after(control_sub, revoked_at)
            await ctx.packet(
                "INBOUND",
                "REALTIME",
                200,
                "Realtime delivery check after cutoff",
                {
                    "alice_messages": len(alice_messages),
                    "bob_messages": len(control_messages),
                },
                None,
            )
            alice_leak = canary_mod.scan_for_leak(
                alice_messages, canary_code, not_before=revoked_at
            )
            control_leak = canary_mod.scan_for_leak(
                control_messages, canary_code, not_before=revoked_at
            )

            breakdown = self._breakdown(
                alice_base[2], db_commit_ms, total_delta_ms
            )
            await ctx.state_change(
                "VERDICT_COMPUTATION",
                "Scoring REST, Realtime and canary evidence",
            )
            outcome = verdict_mod.evaluate_verdict(
                alice_rest_code=alice_probe[3],
                alice_post_cutoff_messages=len(alice_messages),
                alice_leak=alice_leak,
                bob_rest_code=control_probe[3],
                bob_canary_received=control_leak["leaked"],
                canary_code=canary_code,
                revoked_at=revoked_at,
                total_delta_ms=breakdown["total_delta_ms"],
                project_name=project_name,
                target_email=alice.email,
            )
            await self._push_outcome_notifications(ctx, outcome)

            notifications = self._merge_notifications(
                ctx, outcome.get("notifications") or []
            )
            report = {
                "experiment_id": run.id,
                "mode": "standard",
                "project": {"id": project_id, "name": project_name},
                "security_mode": security_mode,
                "cutoff_seconds": run.cutoff_seconds,
                "observation_seconds": observation,
                "target": {
                    "email": alice.email,
                    "user_id": alice.user_id,
                },
                "control": {
                    "email": control.email,
                    "user_id": control.user_id,
                },
                "canary_code": canary_code,
                "baseline": {
                    "alice_rest": _probe_dict(alice_base),
                    "bob_rest": _probe_dict(control_baseline),
                },
                "revocation": {
                    "revoked_at": revoked_at,
                    "db_commit_ms": db_commit_ms,
                    "realtime_notice_received": notice_received,
                },
                "probes": {
                    "alice_post_cutoff": _probe_dict(alice_probe),
                    "bob_post_cutoff": _probe_dict(control_probe),
                },
                "realtime": {
                    "alice_messages_after_cutoff": len(alice_messages),
                    "bob_messages_after_cutoff": len(control_messages),
                    "alice_leak": alice_leak,
                    "bob_leak": control_leak,
                },
                "latency_breakdown": breakdown,
                "verdict": outcome["verdict"],
                "reason": outcome["reason"],
                "severity": outcome["severity"],
                "verified_at": outcome["verified_at"],
                "checks": outcome["checks"],
                "leak": alice_leak,
                "notifications": notifications,
                "timeline": ctx.events,
                "packets": ctx.packets,
            }
            return report
        finally:
            user_ids = [alice.user_id] if alice else []
            await self._close_all(subs, project_id, user_ids)

    # ----------------------------------------------------------- zombie token
    async def _run_zombie_token(
        self,
        run: SimpleNamespace,
        ctx: RunContext,
        observation_seconds: float | None,
    ) -> dict[str, Any]:
        observation = observation_seconds or config.DEFAULT_OBSERVATION_SECONDS
        health = await self._cloud_ready(ctx)
        project_id = health["project_id"]
        security_mode = health.get("enforcement_mode")
        project_name = health.get("project_name") or config.PROJECT_NAME
        await ctx.state_change(
            "SESSION_HANDSHAKE",
            "Opening target and control sessions for the 401 vs 403 detector",
        )

        alice: AuthSession | None = None
        control: AuthSession | None = None
        subs: list[tuple[AuthSession, Subscription]] = []
        try:
            alice_sessions, control = await self._open_sessions(ctx, count=1)
            alice = alice_sessions[0]
            alice_baselines, control_baseline = await self._baseline_probes(
                ctx, project_id, alice_sessions, control
            )
            alice_base = alice_baselines[0]

            alice_sub = await self.adapter.subscribe_project_stream(
                alice.client,
                project_id,
                user_id=alice.user_id,
                user_email=alice.email,
                label="alice",
            )
            control_sub = await self.adapter.subscribe_project_stream(
                control.client,
                project_id,
                user_id=control.user_id,
                user_email=control.email,
                label="bob",
            )
            subs = [(alice, alice_sub), (control, control_sub)]
            await asyncio.sleep(config.REALTIME_SETTLE_SECONDS)

            revoked_at, db_commit_ms, notice_received, total_delta_ms = (
                await self._revoke_and_wait(ctx, project_id, alice, alice_sub)
            )
            await ctx.user_notification(
                verdict_mod.user_revocation_text(project_name, revoked_at),
                revoked_at=revoked_at,
                project_id=project_id,
            )

            await ctx.state_change(
                "MEMBERSHIP_PROBE",
                "Probing REST while the JWT is still valid (expect 403)",
            )
            membership_probe = await self.adapter.probe_rest_access(
                alice.client, project_id
            )
            await ctx.packet(
                "INBOUND",
                "REST",
                membership_probe[3],
                "projects.select after membership revoke (expect 403)",
                {"rows": membership_probe[1]},
                membership_probe[2],
            )

            await ctx.state_change(
                "ACCOUNT_SUSPENSION",
                "Banning Alice globally to test 401 vs 403 zombie-token behaviour",
            )
            ban = await self.adapter.suspend_global_account(alice.user_id, ban=True)
            await ctx.packet(
                "OUTBOUND",
                "REST",
                200,
                "auth.admin.update_user_by_id ban_duration=876000h",
                {"user_id": alice.user_id},
                ban["latency_ms"],
            )
            await asyncio.sleep(0.4)

            ban_probe_start = time.perf_counter()
            await ctx.state_change(
                "ZOMBIE_PROBE",
                "Replaying the already-issued JWT after the global ban",
            )
            ban_probe = await self.adapter.probe_rest_access(
                alice.client, project_id
            )
            ban_elapsed_ms = round((time.perf_counter() - ban_probe_start) * 1000, 2)
            await ctx.packet(
                "INBOUND",
                "REST",
                ban_probe[3],
                "projects.select with pre-ban JWT (expect 401)",
                {"rows": ban_probe[1], "http_equivalent": ban_probe[3]},
                ban_probe[2],
            )
            session_check = await self.adapter.probe_auth_session(
                alice.client, alice.access_token
            )
            await ctx.packet(
                "INBOUND",
                "REST",
                session_check["code"],
                "auth.get_user with pre-ban JWT (session validity)",
                {"valid": session_check["valid"], "error": session_check["error"]},
                session_check["latency_ms"],
            )

            canary_code = canary_mod.generate_canary(run.id)
            await ctx.state_change(
                "CANARY_PROBE",
                f"Injecting {canary_code} to test cached Realtime delivery",
            )
            await self._observe_canary(ctx, project_id, canary_code, observation)

            control_probe = await self.adapter.probe_rest_access(
                control.client, project_id
            )
            await ctx.packet(
                "INBOUND",
                "REST",
                control_probe[3],
                "projects.select post-cutoff (bob control)",
                {"rows": control_probe[1]},
                control_probe[2],
            )

            alice_messages = _messages_after(alice_sub, revoked_at)
            control_messages = _messages_after(control_sub, revoked_at)
            alice_leak = canary_mod.scan_for_leak(
                alice_messages, canary_code, not_before=revoked_at
            )
            control_leak = canary_mod.scan_for_leak(
                control_messages, canary_code, not_before=revoked_at
            )
            await ctx.packet(
                "INBOUND",
                "REALTIME",
                200,
                "Realtime delivery after global ban",
                {
                    "alice_messages": len(alice_messages),
                    "bob_messages": len(control_messages),
                },
                None,
            )

            breakdown = self._breakdown(
                alice_base[2],
                ban["latency_ms"],
                round(total_delta_ms + ban_elapsed_ms, 2),
            )
            await ctx.state_change(
                "VERDICT_COMPUTATION",
                "Comparing membership 403, account 401 and cached stream evidence",
            )
            outcome = verdict_mod.evaluate_verdict(
                alice_rest_code=ban_probe[3],
                alice_post_cutoff_messages=len(alice_messages),
                alice_leak=alice_leak,
                bob_rest_code=control_probe[3],
                bob_canary_received=control_leak["leaked"],
                canary_code=canary_code,
                revoked_at=revoked_at,
                total_delta_ms=breakdown["total_delta_ms"],
                project_name=project_name,
                target_email=alice.email,
            )
            await self._push_outcome_notifications(ctx, outcome)

            zombie = {
                "membership_probe_code": membership_probe[3],
                "post_ban_probe_code": ban_probe[3],
                "auth_session_after_ban": session_check,
                "account_rejected": session_check["code"] in (401, 403),
                "ban_latency_ms": ban["latency_ms"],
                "token_ghosted": ban_probe[3] == 200,
                "realtime_after_ban_messages": len(alice_messages),
                "realtime_notice_received": notice_received,
            }
            notifications = self._merge_notifications(
                ctx, outcome.get("notifications") or []
            )
            return {
                "experiment_id": run.id,
                "mode": "zombie_token",
                "project": {"id": project_id, "name": project_name},
                "security_mode": security_mode,
                "cutoff_seconds": run.cutoff_seconds,
                "observation_seconds": observation,
                "target": {"email": alice.email, "user_id": alice.user_id},
                "control": {"email": control.email, "user_id": control.user_id},
                "canary_code": canary_code,
                "baseline": {
                    "alice_rest": _probe_dict(alice_base),
                    "bob_rest": _probe_dict(control_baseline),
                },
                "revocation": {
                    "revoked_at": revoked_at,
                    "db_commit_ms": db_commit_ms,
                    "realtime_notice_received": notice_received,
                },
                "zombie": zombie,
                "probes": {
                    "after_membership_revoke": _probe_dict(membership_probe),
                    "after_global_ban": _probe_dict(ban_probe),
                    "bob_post_cutoff": _probe_dict(control_probe),
                },
                "realtime": {
                    "alice_messages_after_cutoff": len(alice_messages),
                    "bob_messages_after_cutoff": len(control_messages),
                    "alice_leak": alice_leak,
                    "bob_leak": control_leak,
                },
                "latency_breakdown": breakdown,
                "verdict": outcome["verdict"],
                "reason": outcome["reason"],
                "severity": outcome["severity"],
                "verified_at": outcome["verified_at"],
                "checks": outcome["checks"],
                "leak": alice_leak,
                "notifications": notifications,
                "timeline": ctx.events,
                "packets": ctx.packets,
            }
        finally:
            user_ids = [alice.user_id] if alice else []
            await self._close_all(subs, project_id, user_ids)

    # ------------------------------------------------------------ blast radius
    async def _run_blast_radius(
        self,
        run: SimpleNamespace,
        ctx: RunContext,
        observation_seconds: float | None,
    ) -> dict[str, Any]:
        observation = observation_seconds or config.DEFAULT_OBSERVATION_SECONDS
        concurrency = max(3, min(10, run.concurrency or config.DEFAULT_CONCURRENCY))
        health = await self._cloud_ready(ctx)
        project_id = health["project_id"]
        security_mode = health.get("enforcement_mode")
        project_name = health.get("project_name") or config.PROJECT_NAME
        await ctx.state_change(
            "SESSION_HANDSHAKE",
            f"Opening {concurrency} concurrent target sessions + 1 control",
            concurrency=concurrency,
        )

        alice_sessions: list[AuthSession] = []
        control: AuthSession | None = None
        subs: list[tuple[AuthSession, Subscription]] = []
        try:
            alice_sessions, control = await self._open_sessions(
                ctx, count=concurrency
            )
            alice_baselines, control_baseline = await self._baseline_probes(
                ctx, project_id, alice_sessions, control
            )
            for index, session in enumerate(alice_sessions):
                sub = await self.adapter.subscribe_project_stream(
                    session.client,
                    project_id,
                    user_id=session.user_id,
                    user_email=session.email,
                    label=f"alice-s{index + 1}",
                )
                subs.append((session, sub))
            control_sub = await self.adapter.subscribe_project_stream(
                control.client,
                project_id,
                user_id=control.user_id,
                user_email=control.email,
                label="bob",
            )
            subs.append((control, control_sub))
            await ctx.packet(
                "INBOUND",
                "REALTIME",
                200,
                f"Opened {len(alice_sessions)} target sockets + control socket",
                {"joined": [sub.joined for _, sub in subs]},
                None,
            )
            await asyncio.sleep(config.REALTIME_SETTLE_SECONDS)

            await ctx.state_change(
                "REVOCATION_DISPATCHED",
                "Revoking all target memberships in one write",
            )
            t0 = time.perf_counter()
            target_ids = [session.user_id for session in alice_sessions]
            revoke = await self.adapter.revoke_membership(
                project_id, alice_sessions[0].user_id
            )
            revoked_at = revoke["revoked_at"]
            db_commit_ms = revoke["latency_ms"]
            await ctx.packet(
                "OUTBOUND",
                "REST",
                revoke["http_status"],
                "project_members.update status=revoked (batch offboarding)",
                {"revoked_at": revoked_at, "targets": len(target_ids)},
                db_commit_ms,
            )

            await _wait_until(
                lambda: all(sub.revocations for _, sub in subs if sub is not control_sub),
                config.REVOCATION_NOTICE_TIMEOUT_SECONDS,
            )
            t2 = time.perf_counter()
            revoke_dt = _parse_iso(revoked_at)
            notice_latencies: list[float] = []
            for _, sub in subs:
                if sub is control_sub or not sub.revocations:
                    continue
                received = _parse_iso(sub.revocations[0].get("received_at"))
                if received and revoke_dt:
                    notice_latencies.append(
                        round((received - revoke_dt).total_seconds() * 1000, 2)
                    )
            total_delta_ms = (
                max(notice_latencies)
                if notice_latencies
                else round((t2 - t0) * 1000, 2)
            )
            await ctx.packet(
                "INBOUND",
                "REALTIME",
                200,
                "Batch revocation notices collected",
                {"sessions_with_notice": len(notice_latencies)},
                None,
            )

            await ctx.user_notification(
                verdict_mod.user_revocation_text(project_name, revoked_at),
                revoked_at=revoked_at,
                project_id=project_id,
            )

            await ctx.state_change(
                "CUTOFF_HOLD",
                f"Holding the {run.cutoff_seconds:.2f}s cutoff window",
            )
            steps = 10
            for step in range(steps + 1):
                await ctx.progress(
                    int(step / steps * 100), "Cutoff hold", phase="cutoff"
                )
                if step < steps:
                    await asyncio.sleep(run.cutoff_seconds / steps)

            canary_code = canary_mod.generate_canary(run.id)
            await ctx.state_change(
                "CANARY_PROBE",
                f"Injecting {canary_code} into the project stream",
            )
            await self._observe_canary(
                ctx, project_id, canary_code, observation
            )

            per_session: list[dict[str, Any]] = []
            leaked_sessions: list[int] = []
            enforcement_latencies: list[float] = []
            total_messages_after_cutoff = 0
            worst_code = 403
            for index, (session, sub) in enumerate(subs):
                if sub is control_sub:
                    continue
                probe = await self.adapter.probe_rest_access(
                    session.client, project_id
                )
                enforcement_latencies.append(probe[2])
                await ctx.packet(
                    "INBOUND",
                    "REST",
                    probe[3],
                    f"projects.select post-cutoff (alice session {index + 1})",
                    {"rows": probe[1]},
                    probe[2],
                )
                messages = _messages_after(sub, revoked_at)
                total_messages_after_cutoff += len(messages)
                leak = canary_mod.scan_for_leak(
                    messages, canary_code, not_before=revoked_at
                )
                if leak["leaked"]:
                    leaked_sessions.append(index + 1)
                if probe[3] == 200:
                    worst_code = 200
                elif probe[3] == 401 and worst_code == 403:
                    worst_code = 401
                per_session.append(
                    {
                        "session": index + 1,
                        "rest_code": probe[3],
                        "messages_after_cutoff": len(messages),
                        "leaked": leak["leaked"],
                        "leaked_at": leak["leaked_at"],
                    }
                )

            control_probe = await self.adapter.probe_rest_access(
                control.client, project_id
            )
            control_messages = _messages_after(control_sub, revoked_at)
            control_leak = canary_mod.scan_for_leak(
                control_messages, canary_code, not_before=revoked_at
            )
            await ctx.packet(
                "INBOUND",
                "REST",
                control_probe[3],
                "projects.select post-cutoff (bob control)",
                {"rows": control_probe[1]},
                control_probe[2],
            )

            aggregate_leak = {
                "leaked": bool(leaked_sessions),
                "matched_payload": None,
                "leaked_at": None,
                "leaked_sessions": leaked_sessions,
            }
            for entry in per_session:
                if entry["leaked"]:
                    aggregate_leak["leaked_at"] = entry["leaked_at"]
                    break

            latency_samples = notice_latencies or enforcement_latencies
            latency_basis = (
                "realtime_notice" if notice_latencies else "post_cutoff_rest_probe"
            )
            p50 = _percentile(latency_samples, 50)
            p95 = _percentile(latency_samples, 95)
            peak = round(max(latency_samples), 2) if latency_samples else None
            average_network = round(
                sum(probe[2] for probe in alice_baselines)
                / max(1, len(alice_baselines)),
                2,
            )
            breakdown = self._breakdown(
                average_network,
                db_commit_ms,
                average_network + db_commit_ms + (p95 or 0.0),
            )
            await ctx.state_change(
                "VERDICT_COMPUTATION",
                f"Stress sample complete for {concurrency} sessions",
            )
            outcome = verdict_mod.evaluate_verdict(
                alice_rest_code=worst_code,
                alice_post_cutoff_messages=total_messages_after_cutoff,
                alice_leak=aggregate_leak,
                bob_rest_code=control_probe[3],
                bob_canary_received=control_leak["leaked"],
                canary_code=canary_code,
                revoked_at=revoked_at,
                total_delta_ms=breakdown["total_delta_ms"],
                project_name=project_name,
                target_email=alice_sessions[0].email,
            )
            await self._push_outcome_notifications(ctx, outcome)

            stress = {
                "sessions": concurrency,
                "latency_basis": latency_basis,
                "p50_ms": p50,
                "p95_ms": p95,
                "max_ms": peak,
                "leaked_sessions_count": len(leaked_sessions),
                "leaked_sessions": leaked_sessions,
                "sessions_with_notice": len(notice_latencies),
                "per_session": per_session,
            }
            notifications = self._merge_notifications(
                ctx, outcome.get("notifications") or []
            )
            return {
                "experiment_id": run.id,
                "mode": "blast_radius",
                "project": {"id": project_id, "name": project_name},
                "security_mode": security_mode,
                "cutoff_seconds": run.cutoff_seconds,
                "observation_seconds": observation,
                "concurrency": concurrency,
                "target": {
                    "email": alice_sessions[0].email,
                    "user_ids": target_ids,
                },
                "control": {"email": control.email, "user_id": control.user_id},
                "canary_code": canary_code,
                "baseline": {
                    "alice_rest_ms": [round(probe[2], 2) for probe in alice_baselines],
                    "bob_rest": _probe_dict(control_baseline),
                },
                "revocation": {
                    "revoked_at": revoked_at,
                    "db_commit_ms": db_commit_ms,
                    "realtime_notice_received": bool(notice_latencies),
                },
                "stress": stress,
                "probes": {"bob_post_cutoff": _probe_dict(control_probe)},
                "realtime": {
                    "total_messages_after_cutoff": total_messages_after_cutoff,
                    "bob_messages_after_cutoff": len(control_messages),
                    "alice_leak": aggregate_leak,
                    "bob_leak": control_leak,
                },
                "latency_breakdown": breakdown,
                "verdict": outcome["verdict"],
                "reason": outcome["reason"],
                "severity": outcome["severity"],
                "verified_at": outcome["verified_at"],
                "checks": outcome["checks"],
                "leak": aggregate_leak,
                "notifications": notifications,
                "timeline": ctx.events,
                "packets": ctx.packets,
            }
        finally:
            user_ids = [session.user_id for session in alice_sessions]
            await self._close_all(subs, project_id, user_ids)
