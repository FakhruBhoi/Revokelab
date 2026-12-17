"""Unit tests for the canary scanner and outage-aware verdict rules."""

from __future__ import annotations

import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.canary import generate_canary, scan_for_leak  # noqa: E402
from app.verdict import evaluate_verdict  # noqa: E402

CANARY = "CANARY-EXP1-DEADBEEF-POST_REVOKE"
NOW = datetime.now(timezone.utc)
CUTOFF = (NOW - timedelta(seconds=1)).isoformat()


def _envelope(payload: dict, received_at: datetime) -> dict:
    return {"payload": payload, "received_at": received_at.isoformat()}


def _leak_envelope(received_at: datetime, canary: str = CANARY) -> dict:
    return _envelope(
        {
            "eventType": "INSERT",
            "new": {
                "project_id": "project-1",
                "message_code": canary,
                "content": f"secret [{canary}]",
                "created_at": received_at.isoformat(),
            },
        },
        received_at,
    )


def _verdict(**overrides):
    arguments = {
        "alice_rest_code": 403,
        "alice_post_cutoff_messages": 0,
        "alice_leak": {"leaked": False, "leaked_at": None, "matched_payload": None},
        "bob_rest_code": 200,
        "bob_canary_received": True,
        "canary_code": CANARY,
        "revoked_at": CUTOFF,
        "total_delta_ms": 42.0,
        "project_name": "Project Alpha",
        "target_email": "alice@revokelab.test",
    }
    arguments.update(overrides)
    return evaluate_verdict(**arguments)


def test_generate_canary_format_and_uniqueness():
    first = generate_canary(7)
    second = generate_canary(7)
    assert first.startswith("CANARY-EXP7-")
    assert first.endswith("-POST_REVOKE")
    assert first != second


def test_scan_detects_canary_after_cutoff():
    result = scan_for_leak(
        [_leak_envelope(NOW)], CANARY, not_before=CUTOFF
    )
    assert result["leaked"] is True
    assert result["matched_payload"]["new"]["message_code"] == CANARY
    assert result["leaked_at"] is not None


def test_scan_ignores_canary_before_cutoff():
    old = NOW - timedelta(seconds=5)
    result = scan_for_leak(
        [_leak_envelope(old)], CANARY, not_before=CUTOFF
    )
    assert result["leaked"] is False
    assert result["skipped_before_cutoff"] == 1


def test_scan_ignores_unrelated_payloads():
    result = scan_for_leak(
        [_envelope({"new": {"message_code": "OTHER"}}, NOW)],
        CANARY,
        not_before=CUTOFF,
    )
    assert result["leaked"] is False


def test_verdict_pass_requires_control_confirmation():
    outcome = _verdict()
    assert outcome["verdict"] == "PASS"
    assert outcome["checks"]["control_confirmed"] is True
    assert "CONFIRMED" in outcome["notifications"][1]["text"]


def test_verdict_fail_on_canary_leak():
    outcome = _verdict(
        alice_rest_code=403,
        alice_post_cutoff_messages=1,
        alice_leak={
            "leaked": True,
            "leaked_at": NOW.isoformat(),
            "matched_payload": {"new": {"message_code": CANARY}},
        },
    )
    assert outcome["verdict"] == "FAIL"
    admin = outcome["notifications"][1]
    assert "SECURITY ALERT" in admin["text"]
    assert CANARY in admin["text"]


def test_verdict_fail_on_post_cutoff_200():
    outcome = _verdict(alice_rest_code=200)
    assert outcome["verdict"] == "FAIL"
    assert outcome["checks"]["alice_rest_code"] == 200


def test_verdict_inconclusive_when_control_fails():
    outcome = _verdict(bob_canary_received=False)
    assert outcome["verdict"] == "INCONCLUSIVE"
    assert "INCONCLUSIVE" in outcome["notifications"][1]["text"]


def test_verdict_inconclusive_when_control_rest_fails():
    outcome = _verdict(bob_rest_code=503)
    assert outcome["verdict"] == "INCONCLUSIVE"


@pytest.mark.parametrize("code", [401, 403])
def test_verdict_pass_accepts_401_and_403(code):
    outcome = _verdict(alice_rest_code=code)
    assert outcome["verdict"] == "PASS"
