"""Cryptographic canary watermark and byte-level leak scanner."""

from __future__ import annotations

import json
import secrets
from datetime import datetime, timezone
from typing import Any


def generate_canary(experiment_id: int) -> str:
    """Build a unique, human-readable tracking string for one experiment."""
    token = secrets.token_hex(4).upper()
    return f"CANARY-EXP{experiment_id}-{token}-POST_REVOKE"


def _parse_timestamp(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip().replace("Z", "+00:00")
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _body_timestamp(body: Any) -> str | None:
    """Pick the row timestamp out of a realtime change payload."""
    if not isinstance(body, dict):
        return None
    data = body.get("data") if isinstance(body.get("data"), dict) else body
    if not isinstance(data, dict):
        return None
    new = data.get("new") if isinstance(data.get("new"), dict) else data
    if not isinstance(new, dict):
        return None
    for key in ("created_at", "commit_timestamp", "revoked_at", "updated_at"):
        value = new.get(key)
        if isinstance(value, str) and value:
            return value
    return None


def _encode(body: Any) -> bytes:
    try:
        return json.dumps(body, default=str, sort_keys=True).encode("utf-8")
    except Exception:  # pragma: no cover - defensive
        return str(body).encode("utf-8", "ignore")


def scan_for_leak(
    received_payloads: list[dict] | None,
    canary_code: str,
    not_before: str | datetime | None = None,
) -> dict[str, Any]:
    """Inspect every post-cutoff payload for the canary at byte level.

    ``received_payloads`` is a list of envelopes shaped
    ``{"payload": <realtime change>, "received_at": <iso8601>}``.
    Envelopes older than ``not_before`` are skipped.
    """
    needle = canary_code.encode("utf-8")
    cutoff = _parse_timestamp(not_before)
    scanned = 0
    skipped = 0

    for item in received_payloads or []:
        if not isinstance(item, dict):
            item = {"payload": item}
        received_at = item.get("received_at")
        body = item.get("payload", item)
        payload_time = _parse_timestamp(received_at) or _parse_timestamp(
            _body_timestamp(body)
        )

        if cutoff is not None and payload_time is not None and payload_time < cutoff:
            skipped += 1
            continue

        scanned += 1
        if needle in _encode(body):
            return {
                "leaked": True,
                "matched_payload": body,
                "leaked_at": received_at
                or (payload_time.isoformat() if payload_time else None),
                "scanned": scanned,
                "skipped_before_cutoff": skipped,
            }

    return {
        "leaked": False,
        "matched_payload": None,
        "leaked_at": None,
        "scanned": scanned,
        "skipped_before_cutoff": skipped,
    }
