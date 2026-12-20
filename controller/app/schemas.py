"""Pydantic v2 request, response and telemetry schemas."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

SecurityMode = Literal["strict_rls", "vulnerable_public_stream", "cached_ttl_sim"]
ExperimentMode = Literal["standard", "zombie_token", "blast_radius"]

EventType = Literal[
    "state_transition",
    "packet_log",
    "cutoff_progress",
    "user_notification",
    "admin_notification",
    "verdict_ready",
]


class AdminVerifyRequest(BaseModel):
    access_token: str = Field(min_length=10)



class RunExperimentRequest(BaseModel):
    mode: ExperimentMode = "standard"
    cutoff_seconds: float = Field(default=1.5, ge=0.2, le=30.0)
    concurrency: int = Field(default=5, ge=3, le=10)
    observation_seconds: float | None = Field(default=None, ge=0.5, le=15.0)
    security_mode: SecurityMode | None = None


class SecurityModeRequest(BaseModel):
    mode: SecurityMode


class MemberStatusRequest(BaseModel):
    user_email: str = Field(min_length=3)
    status: Literal["active", "revoked"]


class ScheduleRevocationRequest(BaseModel):
    user_email: str = Field(default="alice@revokelab.test", min_length=3)
    delay_seconds: float = Field(gt=0, le=86400)


class CanaryRequest(BaseModel):
    canary_code: str | None = None


class ProjectMessageRequest(BaseModel):
    content: str = Field(min_length=1, max_length=4000)
    message_code: str = Field(default="ADMIN_DIRECTIVE", max_length=80)
    sender_email: str | None = None


class PacketFrame(BaseModel):
    direction: Literal["OUTBOUND", "INBOUND"]
    channel: Literal["REST", "REALTIME"]
    status_code: int | None = None
    summary: str = ""
    payload_preview: str = ""
    latency_ms: float | None = None


class LatencyBreakdown(BaseModel):
    network_ms: float = 0.0
    db_commit_ms: float = 0.0
    enforcement_ms: float = 0.0
    total_delta_ms: float = 0.0


class TelemetryFrame(BaseModel):
    event_type: EventType
    experiment_id: int | None = None
    state: str = "IDLE"
    timestamp: str
    message: str | None = None
    packet: PacketFrame | None = None
    latency_breakdown: LatencyBreakdown | None = None
    data: dict[str, Any] = Field(default_factory=dict)


class RunExperimentResponse(BaseModel):
    experiment_id: int
    status: str
    mode: ExperimentMode
    cutoff_seconds: float
    concurrency: int
    message: str


class HealthResponse(BaseModel):
    status: str
    service: str
    version: str
    credentials_configured: bool
    database: str
    telemetry_clients: int
    cloud: dict[str, Any]


class ReportAttemptRequest(BaseModel):
    user_email: str = Field(..., min_length=1, max_length=254)
    endpoint: str = Field(..., min_length=1, max_length=200)
    status_code: int = Field(default=403, ge=100, le=599)
    ip_address: str | None = Field(default=None, max_length=64)
    location: str | None = Field(default=None, max_length=120)
    actor_type: Literal["EMPLOYEE", "EXTERNAL"] | None = None


class SimulateAttackRequest(BaseModel):
    mode: Literal["employee", "external"] = "external"
