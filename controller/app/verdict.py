"""Outage-aware verdict engine and timestamped alert builder."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

PROJECT_NAME_DEFAULT = "Project Alpha"
DELTA = "\u0394"


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _fmt_ms(value: float | None) -> str:
    if value is None:
        return "n/a"
    return f"{value:.0f}"


def user_revocation_text(
    project_name: str, revoked_at: str | None, user_email: str | None = None
) -> str:
    stamp = revoked_at or _iso_now()
    return f"Access Revoked: Your access to {project_name} was removed at {stamp}."


def build_latency_breakdown(
    *,
    network_ms: float,
    db_commit_ms: float,
    enforcement_ms: float,
    total_delta_ms: float,
) -> dict[str, float]:
    return {
        "network_ms": round(float(network_ms or 0.0), 2),
        "db_commit_ms": round(float(db_commit_ms or 0.0), 2),
        "enforcement_ms": round(max(0.0, float(enforcement_ms or 0.0)), 2),
        "total_delta_ms": round(float(total_delta_ms or 0.0), 2),
    }


def evaluate_verdict(
    *,
    alice_rest_code: int,
    alice_post_cutoff_messages: int,
    alice_leak: dict[str, Any] | None,
    bob_rest_code: int,
    bob_canary_received: bool,
    canary_code: str,
    revoked_at: str | None,
    total_delta_ms: float,
    project_name: str = PROJECT_NAME_DEFAULT,
    target_email: str | None = None,
) -> dict[str, Any]:
    """Apply the strict outage-aware rules and build both notifications."""
    verified_at = _iso_now()
    leak = alice_leak or {}
    alice_rest_code = int(alice_rest_code or 0)
    bob_rest_code = int(bob_rest_code or 0)

    control_confirmed = bool(bob_canary_received) and bob_rest_code == 200
    target_blocked = alice_rest_code in (401, 403)
    leaked_messages = int(alice_post_cutoff_messages or 0)
    canary_leaked = bool(leak.get("leaked"))
    leaked = canary_leaked or leaked_messages > 0

    if leaked:
        verdict = "FAIL"
        if canary_leaked:
            reason = (
                f"Canary {canary_code} reached the target after the cutoff "
                f"at {leak.get('leaked_at') or verified_at}."
            )
        elif alice_rest_code == 200:
            reason = (
                "Post-cutoff REST probe returned 200 for the revoked target."
            )
        else:
            reason = (
                f"Target received {leaked_messages} message(s) after the cutoff."
            )
    elif alice_rest_code == 200:
        verdict = "FAIL"
        reason = "Post-cutoff REST probe returned 200 for the revoked target."
    elif not control_confirmed:
        verdict = "INCONCLUSIVE"
        reason = (
            "Control user did not confirm delivery inside the outage window; "
            "enforcement cannot be proven."
        )
    elif target_blocked and leaked_messages == 0:
        verdict = "PASS"
        reason = (
            "Target is blocked on REST and Realtime while the control user "
            "stayed healthy."
        )
    else:
        verdict = "INCONCLUSIVE"
        reason = (
            "Probe combination is ambiguous (target REST code "
            f"{alice_rest_code}, control healthy={control_confirmed})."
        )

    severity = {"PASS": "success", "FAIL": "critical"}.get(verdict, "warning")

    if verdict == "PASS":
        admin_text = (
            f"CONFIRMED: Alice is NO LONGER part of {project_name} "
            f"(Verified blocked at {verified_at}, {DELTA}t = "
            f"{_fmt_ms(total_delta_ms)} ms, {leaked_messages} post-cutoff leaks)."
        )
    elif verdict == "FAIL":
        if canary_leaked:
            admin_text = (
                f"SECURITY ALERT: Alice STILL HAS ACCESS to {project_name} "
                f"after cutoff! Canary {canary_code} leaked at "
                f"{leak.get('leaked_at') or verified_at}."
            )
        else:
            admin_text = (
                f"SECURITY ALERT: Alice STILL HAS ACCESS to {project_name} "
                f"after cutoff! REST returned {alice_rest_code} at {verified_at} "
                f"(canary {canary_code} not observed)."
            )
    else:
        admin_text = (
            f"INCONCLUSIVE: Control user Bob did not confirm delivery at "
            f"{verified_at} \u2014 check cloud connectivity."
        )

    user_notice = {
        "type": "user_notification",
        "target": target_email or "target user",
        "text": user_revocation_text(project_name, revoked_at),
        "created_at": verified_at,
        "severity": "info",
    }
    admin_notice = {
        "type": "admin_notification",
        "target": "administrator",
        "text": admin_text,
        "created_at": verified_at,
        "severity": severity,
    }

    return {
        "verdict": verdict,
        "reason": reason,
        "severity": severity,
        "verified_at": verified_at,
        "checks": {
            "alice_rest_code": alice_rest_code,
            "alice_post_cutoff_messages": leaked_messages,
            "alice_canary_leaked": canary_leaked,
            "target_blocked": target_blocked,
            "bob_rest_code": bob_rest_code,
            "bob_canary_received": bool(bob_canary_received),
            "control_confirmed": control_confirmed,
        },
        "leak": leak,
        "notifications": [user_notice, admin_notice],
    }


def build_certificate(report: dict[str, Any]) -> dict[str, Any]:
    """Create the signed-shape JSON audit certificate for one run."""
    project = report.get("project") or {}
    return {
        "certificate_id": str(uuid4()),
        "issued_at": _iso_now(),
        "issued_by": "RevokeLab Local Controller",
        "experiment": {
            "id": report.get("experiment_id"),
            "mode": report.get("mode"),
            "cutoff_seconds": report.get("cutoff_seconds"),
            "security_mode": report.get("security_mode"),
        },
        "project": {"id": project.get("id"), "name": project.get("name")},
        "target": report.get("target"),
        "control": report.get("control"),
        "canary_code": report.get("canary_code"),
        "revoked_at": (report.get("revocation") or {}).get("revoked_at"),
        "verdict": report.get("verdict"),
        "reason": report.get("reason"),
        "verified_at": report.get("verified_at"),
        "latency_breakdown": report.get("latency_breakdown"),
        "checks": report.get("checks"),
        "notifications": report.get("notifications"),
        "evidence": {
            "timeline_events": len(report.get("timeline") or []),
            "packet_logs": len(report.get("packets") or []),
        },
    }
