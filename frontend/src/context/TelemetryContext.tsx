import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { api, WS_URL } from '../lib/api'
import type {
  HealthResponse,
  NotificationRecord,
  PacketFrame,
  SecurityAlertRecord,
  SecurityMode,
  StressReport,
  TelemetryFrame,
  Verdict,
  VerdictPayload,
} from '../types/telemetry'

type ConnectionState = 'connecting' | 'live' | 'offline'
export type AlertPhase = 'idle' | 'lockdown' | 'cooldown'

interface TelemetryContextValue {
  connectionState: ConnectionState
  apiOnline: boolean
  health: HealthResponse | null
  healthError: string | null
  cloudMode: SecurityMode | null
  modeBusy: boolean
  frames: TelemetryFrame[]
  activeExperimentId: number | null
  activeFrames: TelemetryFrame[]
  state: string
  progress: number
  progressLabel: string
  packets: PacketFrame[]
  notifications: NotificationRecord[]
  verdict: VerdictPayload | null
  verdictName: Verdict | null
  canaryCode: string | null
  stress: StressReport | null
  zombie: Record<string, unknown> | null
  runStartedAt: string | null
  lastTelemetryAt: string | null
  beginExperiment: (experimentId: number) => void
  clearExperiment: () => void
  refreshHealth: () => Promise<void>
  changeSecurityMode: (mode: SecurityMode) => Promise<void>
  securityAlerts: SecurityAlertRecord[]
  criticalAlert: SecurityAlertRecord | null
  alertPhase: AlertPhase
  cooldownSeconds: number
  lastAcknowledgedAt: string | null
  refreshSecurityAlerts: () => Promise<void>
  dismissCriticalAlert: () => void
  stopAlertLockdown: () => void
  clearSecurityAlerts: () => void
}

const TelemetryContext = createContext<TelemetryContextValue | null>(null)

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

function notificationFromFrame(frame: TelemetryFrame): NotificationRecord | null {
  if (frame.event_type !== 'user_notification' && frame.event_type !== 'admin_notification') {
    return null
  }
  const data = asRecord(frame.data)
  return {
    ...data,
    type: frame.event_type,
    target: String(data.target || (frame.event_type === 'admin_notification' ? 'administrator' : 'target user')),
    text: String(data.text || frame.message || ''),
    created_at: String(data.created_at || frame.timestamp),
    severity:
      data.severity === 'success' ||
      data.severity === 'warning' ||
      data.severity === 'critical'
        ? data.severity
        : 'info',
  } as NotificationRecord
}

function frameKey(frame: TelemetryFrame): string {
  return [
    frame.experiment_id ?? 'global',
    frame.event_type,
    frame.timestamp,
    frame.state,
    frame.packet?.channel ?? '',
    frame.packet?.summary ?? '',
    frame.message ?? '',
  ].join('|')
}

export function TelemetryProvider({ children }: { children: ReactNode }) {
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting')
  const [apiOnline, setApiOnline] = useState(false)
  const [health, setHealth] = useState<HealthResponse | null>(null)
  const [healthError, setHealthError] = useState<string | null>(null)
  const [modeBusy, setModeBusy] = useState(false)
  const [frames, setFrames] = useState<TelemetryFrame[]>([])
  const [activeExperimentId, setActiveExperimentId] = useState<number | null>(null)
  const [runStartedAt, setRunStartedAt] = useState<string | null>(null)
  const [optimisticState, setOptimisticState] = useState('IDLE')
  const [securityAlerts, setSecurityAlerts] = useState<SecurityAlertRecord[]>([])
  const [criticalAlert, setCriticalAlert] = useState<SecurityAlertRecord | null>(null)
  const [alertPhase, setAlertPhase] = useState<AlertPhase>('idle')
  const [cooldownSeconds, setCooldownSeconds] = useState(0)
  const [lastAcknowledgedAt, setLastAcknowledgedAt] = useState<string | null>(null)

  const activeExperimentRef = useRef<number | null>(null)
  const seenFrames = useRef<Set<string>>(new Set())
  const mounted = useRef(true)

  const refreshHealth = useCallback(async () => {
    try {
      const payload = await api.health()
      const modeDetail = await api.getSecurityMode().catch(() => null)
      if (!mounted.current) return
      setHealth({
        ...payload,
        cloud: {
          ...payload.cloud,
          enforcement_mode: modeDetail?.mode ?? payload.cloud.enforcement_mode,
        },
      })
      setHealthError(payload.cloud?.error || null)
      setApiOnline(true)
    } catch (error) {
      if (!mounted.current) return
      setApiOnline(false)
      setHealthError(error instanceof Error ? error.message : 'Controller offline')
    }
  }, [])

  const refreshSecurityAlerts = useCallback(async () => {
    try {
      const response = await api.listSecurityAlerts(20)
      if (!mounted.current) return
      setSecurityAlerts(Array.isArray(response.alerts) ? response.alerts : [])
    } catch {
      // Non-blocking: controller may be offline.
    }
  }, [])

  const dismissCriticalAlert = useCallback(() => {
    setCriticalAlert(null)
    setAlertPhase('idle')
    setCooldownSeconds(0)
  }, [])

  const stopAlertLockdown = useCallback(() => {
    setLastAcknowledgedAt(new Date().toISOString())
    setAlertPhase('cooldown')
    setCooldownSeconds(5)
  }, [])

  const clearSecurityAlerts = useCallback(() => {
    setSecurityAlerts([])
    setCriticalAlert(null)
    setAlertPhase('idle')
    setCooldownSeconds(0)
  }, [])

  useEffect(() => {
    if (alertPhase !== 'cooldown') return
    if (cooldownSeconds <= 0) {
      setAlertPhase('idle')
      setCriticalAlert(null)
      return
    }
    const timer = window.setTimeout(() => {
      setCooldownSeconds((prev) => Math.max(0, prev - 1))
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [alertPhase, cooldownSeconds])

  useEffect(() => {
    mounted.current = true
    void refreshHealth()
    void refreshSecurityAlerts()
    const timer = window.setInterval(() => void refreshHealth(), 20000)
    return () => {
      mounted.current = false
      window.clearInterval(timer)
    }
  }, [refreshHealth, refreshSecurityAlerts])

  useEffect(() => {
    let socket: WebSocket | null = null
    let reconnectTimer: number | null = null
    let closedByUs = false
    let attempt = 0

    const connect = () => {
      if (closedByUs) return
      setConnectionState((previous) => (previous === 'live' ? previous : 'connecting'))
      try {
        socket = new WebSocket(WS_URL)
      } catch {
        setConnectionState('offline')
        reconnectTimer = window.setTimeout(connect, 3000)
        return
      }

      socket.onopen = () => {
        attempt = 0
        setConnectionState('live')
      }

      socket.onmessage = (event) => {
        let parsed: Record<string, unknown>
        try {
          parsed = JSON.parse(String(event.data)) as Record<string, unknown>
        } catch {
          return
        }

        if (parsed && parsed.type === 'SECURITY_ALERT') {
          const alert = parsed as unknown as SecurityAlertRecord
          const alertKey = `${alert.id ?? ''}|${alert.user_email}|${alert.attempt_count}|${alert.timestamp ?? alert.created_at ?? ''}`
          if (seenFrames.current.has(alertKey)) return
          seenFrames.current.add(alertKey)
          setSecurityAlerts((previous) => [alert, ...previous].slice(0, 50))
          if (
            alert.severity === 'CRITICAL' ||
            alert.alert_type === 'BRUTE_FORCE_DETECTED' ||
            alert.event_type === 'BRUTE_FORCE_DETECTED'
          ) {
            setCriticalAlert(alert)
            setAlertPhase('lockdown')
            setCooldownSeconds(0)
          }
          return
        }

        const frame = parsed as unknown as TelemetryFrame
        if (!frame || !frame.event_type || !frame.timestamp) return
        const key = frameKey(frame)
        if (seenFrames.current.has(key)) return
        seenFrames.current.add(key)

        const isFresh = Date.now() - new Date(frame.timestamp).getTime() < 120000
        if (
          activeExperimentRef.current === null &&
          frame.experiment_id !== null &&
          isFresh &&
          frame.state !== 'IDLE'
        ) {
          activeExperimentRef.current = frame.experiment_id
          setActiveExperimentId(frame.experiment_id)
          setRunStartedAt(frame.timestamp)
        }

        setFrames((previous) => [...previous.slice(-399), frame])
      }

      socket.onerror = () => {
        setConnectionState('offline')
      }

      socket.onclose = () => {
        setConnectionState('offline')
        if (closedByUs) return
        attempt += 1
        const delay = Math.min(8000, 1200 * attempt)
        reconnectTimer = window.setTimeout(connect, delay)
      }
    }

    connect()
    return () => {
      closedByUs = true
      if (reconnectTimer) window.clearTimeout(reconnectTimer)
      socket?.close()
    }
  }, [])

  const activeFrames = useMemo(
    () =>
      frames.filter(
        (frame) =>
          activeExperimentId !== null && frame.experiment_id === activeExperimentId,
      ),
    [frames, activeExperimentId],
  )

  const state = useMemo(() => {
    for (let index = activeFrames.length - 1; index >= 0; index -= 1) {
      if (activeFrames[index].state) return activeFrames[index].state
    }
    return optimisticState
  }, [activeFrames, optimisticState])

  const progressFrames = useMemo(
    () => activeFrames.filter((frame) => frame.event_type === 'cutoff_progress'),
    [activeFrames],
  )
  const latestProgress = progressFrames.at(-1)
  const progress = useMemo(() => {
    const value = Number(asRecord(latestProgress?.data).percent ?? 0)
    return Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0))
  }, [latestProgress])
  const progressLabel = useMemo(
    () => String(asRecord(latestProgress?.data).label || latestProgress?.message || 'Awaiting run'),
    [latestProgress],
  )

  const packets = useMemo(
    () =>
      activeFrames
        .filter((frame) => frame.event_type === 'packet_log' && frame.packet)
        .map((frame) => ({
          ...(frame.packet as PacketFrame),
          created_at: frame.packet?.created_at || frame.timestamp,
        }))
        .slice(-120)
        .reverse(),
    [activeFrames],
  )

  const notifications = useMemo(() => {
    const collected: NotificationRecord[] = []
    const seen = new Set<string>()
    for (const frame of activeFrames) {
      const notice = notificationFromFrame(frame)
      if (notice) {
        const key = `${notice.type}|${notice.created_at}|${notice.text}`
        if (!seen.has(key)) {
          seen.add(key)
          collected.push(notice)
        }
      }
      if (frame.event_type === 'verdict_ready') {
        const data = asRecord(frame.data)
        const verdictNotices = Array.isArray(data.notifications)
          ? (data.notifications as NotificationRecord[])
          : []
        for (const item of verdictNotices) {
          const key = `${item.type}|${item.created_at}|${item.text}`
          if (!seen.has(key)) {
            seen.add(key)
            collected.push(item)
          }
        }
      }
    }
    return collected.sort(
      (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
    )
  }, [activeFrames])

  const verdictFrame = useMemo(
    () => activeFrames.filter((frame) => frame.event_type === 'verdict_ready').at(-1),
    [activeFrames],
  )

  const verdict = useMemo<VerdictPayload | null>(() => {
    if (!verdictFrame) return null
    const data = asRecord(verdictFrame.data)
    const result = String(data.verdict || '')
    if (result !== 'PASS' && result !== 'FAIL' && result !== 'INCONCLUSIVE') return null
    return {
      verdict: result,
      reason: typeof data.reason === 'string' ? data.reason : undefined,
      notifications: Array.isArray(data.notifications)
        ? (data.notifications as NotificationRecord[])
        : undefined,
      latency_breakdown:
        (data.latency_breakdown as VerdictPayload['latency_breakdown']) ||
        verdictFrame.latency_breakdown ||
        undefined,
      canary_code: typeof data.canary_code === 'string' ? data.canary_code : undefined,
      stress: (data.stress as StressReport | null) || null,
      zombie: (data.zombie as Record<string, unknown> | null) || null,
    }
  }, [verdictFrame])

  const canaryCode = useMemo(() => {
    if (verdict?.canary_code) return verdict.canary_code
    for (let index = activeFrames.length - 1; index >= 0; index -= 1) {
      const data = asRecord(activeFrames[index].data)
      if (typeof data.canary_code === 'string') return data.canary_code
      const message = activeFrames[index].message || ''
      const match = message.match(/CANARY-[A-Z0-9_-]+/)
      if (match) return match[0]
    }
    return null
  }, [activeFrames, verdict])

  const lastTelemetryAt = frames.at(-1)?.timestamp ?? null

  const beginExperiment = useCallback((experimentId: number) => {
    activeExperimentRef.current = experimentId
    setActiveExperimentId(experimentId)
    setRunStartedAt(new Date().toISOString())
    setOptimisticState('QUEUED')
    setFrames((previous) => previous.filter((frame) => frame.experiment_id !== experimentId))
    seenFrames.current = new Set(
      Array.from(seenFrames.current).filter((key) => !key.startsWith(`${experimentId}|`)),
    )
  }, [])

  const clearExperiment = useCallback(() => {
    activeExperimentRef.current = null
    setActiveExperimentId(null)
    setRunStartedAt(null)
    setOptimisticState('IDLE')
  }, [])

  const changeSecurityMode = useCallback(async (mode: SecurityMode) => {
    setModeBusy(true)
    try {
      const response = await api.setSecurityMode(mode)
      setHealth((previous) =>
        previous
          ? {
              ...previous,
              cloud: {
                ...previous.cloud,
                enforcement_mode: response.mode,
                connected: true,
                updated_at: response.updated_at ?? previous.cloud.updated_at,
                latency_ms: response.latency_ms ?? previous.cloud.latency_ms,
                error: null,
              },
            }
          : previous,
      )
    } finally {
      setModeBusy(false)
    }
  }, [])

  const cloudMode = health?.cloud.enforcement_mode ?? null

  const value: TelemetryContextValue = {
    connectionState,
    apiOnline,
    health,
    healthError,
    cloudMode,
    modeBusy,
    frames,
    activeExperimentId,
    activeFrames,
    state,
    progress,
    progressLabel,
    packets,
    notifications,
    verdict,
    verdictName: verdict?.verdict ?? null,
    canaryCode,
    stress: verdict?.stress ?? null,
    zombie: verdict?.zombie ?? null,
    runStartedAt,
    lastTelemetryAt,
    beginExperiment,
    clearExperiment,
    refreshHealth,
    changeSecurityMode,
    securityAlerts,
    criticalAlert,
    alertPhase,
    cooldownSeconds,
    lastAcknowledgedAt,
    refreshSecurityAlerts,
    dismissCriticalAlert,
    stopAlertLockdown,
    clearSecurityAlerts,
  }

  return <TelemetryContext.Provider value={value}>{children}</TelemetryContext.Provider>
}

export function useTelemetry(): TelemetryContextValue {
  const context = useContext(TelemetryContext)
  if (!context) throw new Error('useTelemetry must be used inside TelemetryProvider')
  return context
}
