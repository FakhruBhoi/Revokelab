import type {
  AdminVerificationResponse,
  CanaryInjectionResponse,
  CertificateResponse,
  CloudMessageResponse,
  ExperimentDetailResponse,
  ExperimentListResponse,
  HealthResponse,
  MemberStatusResponse,
  ReportAttemptPayload,
  RunExperimentRequest,
  RunExperimentResponse,
  ScheduledRevocationState,
  SecurityAlertListResponse,
  SecurityAlertRecord,
  SecurityMode,
  SecurityModeResponse,
  SimulateAttackPayload,
  SubjectState,
  SubjectsResponse,
} from '../types/telemetry'

const rawApiBase = import.meta.env.VITE_API_BASE || 'http://127.0.0.1:8000'
export const API_BASE = rawApiBase.replace(/\/+$/, '')
export const WS_URL =
  import.meta.env.VITE_WS_URL || 'ws://127.0.0.1:8000/ws/admin/telemetry'

export class ApiError extends Error {
  status: number

  constructor(message: string, status = 0) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 25000)

  try {
    const response = await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    })

    if (!response.ok) {
      let detail = `${response.status} ${response.statusText}`
      try {
        const body = (await response.json()) as { detail?: string }
        if (body.detail) detail = body.detail
      } catch {
        // Non-JSON error body: keep the HTTP status text.
      }
      throw new ApiError(detail, response.status)
    }

    return (await response.json()) as T
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('The local controller did not answer within 25 seconds.')
    }
    throw new ApiError(
      'The local controller is offline. Start it on 127.0.0.1:8000 and retry.',
    )
  } finally {
    window.clearTimeout(timeout)
  }
}

export const api = {
  health: () => request<HealthResponse>('/api/health'),

  getSecurityMode: () => request<SecurityModeResponse>('/api/cloud/security-mode'),

  setSecurityMode: (mode: SecurityMode) =>
    request<SecurityModeResponse>('/api/cloud/security-mode', {
      method: 'POST',
      body: JSON.stringify({ mode }),
    }),

  runExperiment: (payload: RunExperimentRequest) =>
    request<RunExperimentResponse>('/api/experiments/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listExperiments: (limit = 50) =>
    request<ExperimentListResponse>(`/api/experiments?limit=${limit}`),

  getExperiment: (id: number) =>
    request<ExperimentDetailResponse>(`/api/experiments/${id}`),

  getCertificate: (id: number) =>
    request<CertificateResponse>(`/api/experiments/${id}/certificate`),

  verifyAdmin: (accessToken: string) =>
    request<AdminVerificationResponse>('/api/auth/verify-admin', {
      method: 'POST',
      body: JSON.stringify({ access_token: accessToken }),
    }),


  listSubjects: () => request<SubjectsResponse>('/api/admin/subjects'),

  revokeSubject: (subject: SubjectState['id']) =>
    request<SubjectState>(`/api/admin/subjects/${subject}/revoke`, {
      method: 'POST',
    }),

  restoreSubject: (subject: SubjectState['id']) =>
    request<SubjectState>(`/api/admin/subjects/${subject}/restore`, {
      method: 'POST',
    }),

  setMemberStatus: (userEmail: string, status: 'active' | 'revoked') =>
    request<MemberStatusResponse>('/api/cloud/member-status', {
      method: 'POST',
      body: JSON.stringify({ user_email: userEmail, status }),
    }),

  scheduleRevocation: (userEmail: string, delaySeconds: number) =>
    request<ScheduledRevocationState>('/api/cloud/schedule-revocation', {
      method: 'POST',
      body: JSON.stringify({ user_email: userEmail, delay_seconds: delaySeconds }),
    }),

  cancelScheduledRevocation: () =>
    request<ScheduledRevocationState>('/api/cloud/schedule-revocation', {
      method: 'DELETE',
    }),

  getScheduledRevocation: () =>
    request<ScheduledRevocationState>('/api/cloud/schedule-revocation'),

  injectCanary: (canaryCode?: string) =>
    request<CanaryInjectionResponse>('/api/cloud/canary', {
      method: 'POST',
      body: JSON.stringify({ canary_code: canaryCode || null }),
    }),

  listCloudMessages: (limit = 80) =>
    request<CloudMessageResponse>(`/api/cloud/messages?limit=${limit}`),

  sendCloudMessage: (content: string, messageCode = 'ADMIN_DIRECTIVE', senderEmail?: string) =>
    request<CloudMessageResponse>('/api/cloud/messages', {
      method: 'POST',
      body: JSON.stringify({
        content,
        message_code: messageCode,
        sender_email: senderEmail || null,
      }),
    }),

  listSecurityAlerts: (limit = 20) =>
    request<SecurityAlertListResponse>(`/api/admin/alerts?limit=${limit}`),

  exportSecurityAlerts: (limit = 100) =>
    request<SecurityAlertListResponse & { exported_at?: string }>(
      `/api/admin/alerts/export?limit=${limit}`,
    ),

  reportSecurityAttempt: (payload: ReportAttemptPayload) =>
    request<{ recorded: boolean; alert: SecurityAlertRecord }>('/api/security/report-attempt', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  simulateAttack: (payload: SimulateAttackPayload = { mode: 'external' }) =>
    request<{ mode: string; count: number; latest: SecurityAlertRecord }>(
      '/api/admin/simulate-attack',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
}

export function reportSecurityAttemptSafe(payload: ReportAttemptPayload): void {
  void api.reportSecurityAttempt(payload).catch(() => {
    // Non-blocking telemetry capture: ignore if local controller is offline.
  })
}

export async function downloadCertificate(id: number): Promise<void> {
  const response = await fetch(`${API_BASE}/api/experiments/${id}/certificate`, {
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) {
    throw new ApiError('The certificate is not available yet.', response.status)
  }
  const payload = await response.json()
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `revokelab_certificate_exp${id}.json`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}
