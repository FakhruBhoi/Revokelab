export type SecurityMode = 'strict_rls' | 'vulnerable_public_stream' | 'cached_ttl_sim'
export type ExperimentMode = 'standard' | 'zombie_token' | 'blast_radius'
export type Verdict = 'PASS' | 'FAIL' | 'INCONCLUSIVE'
export type RunStatus = 'queued' | 'running' | 'completed' | 'failed'
export type TelemetryEventType =
  | 'state_transition'
  | 'packet_log'
  | 'cutoff_progress'
  | 'user_notification'
  | 'admin_notification'
  | 'verdict_ready'
  | 'scheduled_revocation_tick'

export interface CloudHealth {
  connected: boolean
  enforcement_mode: SecurityMode | null
  updated_at: string | null
  project_id: string | null
  project_name: string | null
  latency_ms: number
  error: string | null
}

export interface HealthResponse {
  status: string
  service: string
  version: string
  credentials_configured: boolean
  database: string
  telemetry_clients: number
  cloud: CloudHealth
}

export interface PacketFrame {
  direction: 'OUTBOUND' | 'INBOUND'
  channel: 'REST' | 'REALTIME'
  status_code: number | null
  summary: string
  payload_preview: string
  latency_ms: number | null
  created_at?: string
}

export interface LatencyBreakdown {
  network_ms: number
  db_commit_ms: number
  enforcement_ms: number
  total_delta_ms: number
}

export interface TelemetryFrame {
  event_type: TelemetryEventType
  experiment_id: number | null
  state: string
  timestamp: string
  message: string | null
  packet?: PacketFrame | null
  latency_breakdown?: LatencyBreakdown | null
  data?: Record<string, unknown>
}

export interface NotificationRecord {
  type: 'user_notification' | 'admin_notification'
  target: string
  text: string
  created_at: string
  severity: 'info' | 'success' | 'warning' | 'critical'
  revoked_at?: string
  project_id?: string
  channel?: string
  [key: string]: unknown
}

export interface VerdictPayload {
  verdict: Verdict
  reason?: string
  notifications?: NotificationRecord[]
  latency_breakdown?: LatencyBreakdown
  canary_code?: string
  stress?: StressReport | null
  zombie?: Record<string, unknown> | null
}

export interface StressReport {
  sessions: number
  latency_basis: string
  p50_ms: number | null
  p95_ms: number | null
  max_ms: number | null
  leaked_sessions_count: number
  leaked_sessions: number[]
  sessions_with_notice: number
  per_session: Array<{
    session: number
    rest_code: number
    messages_after_cutoff: number
    leaked: boolean
    leaked_at: string | null
  }>
}

export interface ExperimentSummary {
  id: number
  mode: ExperimentMode
  status: RunStatus
  verdict: Verdict | null
  security_mode: SecurityMode | null
  cutoff_seconds: number
  concurrency: number
  project_id: string | null
  target_email: string
  control_email: string | null
  canary_code: string | null
  total_delta_ms: number | null
  latency_breakdown: LatencyBreakdown | Record<string, number>
  notifications: NotificationRecord[]
  error: string | null
  started_at: string | null
  finished_at: string | null
}

export interface ExperimentListResponse {
  count: number
  experiments: ExperimentSummary[]
}

export interface TimelineEvent {
  seq: number
  state: string
  event_type: TelemetryEventType
  message: string | null
  data: Record<string, unknown>
  created_at: string
}

export interface ExperimentDetailResponse {
  experiment: ExperimentSummary & { report: Record<string, unknown> }
  report: ExperimentReport
  timeline: TimelineEvent[]
  packets: PacketFrame[]
  notifications: NotificationRecord[]
  verdict: Verdict | null
  latency_breakdown: LatencyBreakdown | Record<string, number>
}

export interface ExperimentReport {
  experiment_id: number
  mode: ExperimentMode
  project?: { id: string; name: string }
  security_mode?: SecurityMode
  cutoff_seconds?: number
  observation_seconds?: number
  target?: { email: string; user_id: string }
  control?: { email: string; user_id: string }
  canary_code?: string
  revocation?: { revoked_at: string | null; db_commit_ms?: number; realtime_notice_received?: boolean }
  probes?: Record<string, { has_access: boolean; row_count: number; latency_ms: number; http_equivalent: number }>
  realtime?: {
    alice_messages_after_cutoff?: number
    bob_messages_after_cutoff?: number
    alice_leak?: Record<string, unknown>
    bob_leak?: Record<string, unknown>
  }
  zombie?: Record<string, unknown>
  stress?: StressReport
  latency_breakdown?: LatencyBreakdown
  verdict?: Verdict
  reason?: string
  severity?: string
  verified_at?: string
  checks?: Record<string, unknown>
  leak?: Record<string, unknown>
  notifications?: NotificationRecord[]
  timeline?: TimelineEvent[]
  packets?: PacketFrame[]
  [key: string]: unknown
}

export interface RunExperimentRequest {
  mode: ExperimentMode
  cutoff_seconds: number
  concurrency: number
  security_mode?: SecurityMode
}

export interface RunExperimentResponse {
  experiment_id: number
  status: string
  mode: ExperimentMode
  cutoff_seconds: number
  concurrency: number
  message: string
}

export interface SecurityModeResponse {
  mode: SecurityMode
  connected?: boolean
  latency_ms?: number
  updated_at?: string | null
  error?: string | null
}

export interface SubjectState {
  id: 'alice' | 'bob'
  email: string
  user_id: string
  project_id: string
  label: string
  role: string
  status: 'active' | 'revoked'
  revoked_at: string | null
}

export interface SubjectsResponse {
  project_id: string
  subjects: SubjectState[]
}

export interface MemberStatusResponse {
  user_email: string
  email: string
  user_id: string
  project_id: string
  status: 'active' | 'revoked'
  revoked_at: string | null
}

export interface ScheduledRevocationState {
  active: boolean
  user_email?: string
  deadline?: string
  delay_seconds?: number
  remaining_seconds?: number
  cancelled?: boolean
}

export interface CanaryInjectionResponse {
  canary_code: string
  message_id: string | number | null
  created_at: string | null
  latency_ms: number
}

export interface CloudMessageResponse {
  count?: number
  messages?: Array<Record<string, unknown>>
  message?: Record<string, unknown>
}

export interface AdminVerificationResponse {
  user_id: string
  email: string
  project_id: string
  role: string | null
  status: string | null
}

export interface CertificateResponse {
  certificate_id: string
  issued_at: string
  issued_by: string
  experiment: {
    id: number
    mode: ExperimentMode
    cutoff_seconds: number
    security_mode: SecurityMode
  }
  project?: { id: string | null; name: string | null }
  target?: { email: string; user_id: string }
  control?: { email: string; user_id: string }
  canary_code?: string
  revoked_at?: string | null
  verdict?: Verdict
  reason?: string
  verified_at?: string
  latency_breakdown?: LatencyBreakdown
  checks?: Record<string, unknown>
  notifications?: NotificationRecord[]
  evidence?: { timeline_events: number; packet_logs: number }
}

export type SecurityAlertEventType = 'POST_REVOKE_ACCESS' | 'BRUTE_FORCE_DETECTED'
export type SecurityAlertSeverity = 'MEDIUM' | 'HIGH' | 'CRITICAL'
export type SecurityAlertActorType = 'EMPLOYEE' | 'EXTERNAL'

export interface SecurityAlertRecord {
  id?: string | number | null
  type?: 'SECURITY_ALERT'
  alert_type?: SecurityAlertEventType
  event_type?: SecurityAlertEventType
  actor_type: SecurityAlertActorType
  user_email: string
  ip_address: string
  location: string
  endpoint: string
  status_code: number
  attempt_count: number
  severity: SecurityAlertSeverity
  timestamp?: string
  created_at?: string
}

export interface SecurityAlertListResponse {
  count: number
  alerts: SecurityAlertRecord[]
}

export interface ReportAttemptPayload {
  user_email: string
  endpoint: string
  status_code?: number
  ip_address?: string
  location?: string
  actor_type?: SecurityAlertActorType
}

export interface SimulateAttackPayload {
  mode?: 'employee' | 'external'
}
