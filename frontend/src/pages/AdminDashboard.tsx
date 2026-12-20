import { AnimatePresence, motion } from 'framer-motion'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Cloud,
  FileSearch,
  Gauge,
  LoaderCircle,
  PanelRightClose,
  PanelRightOpen,
  Play,
  RadioTower,
  RefreshCw,
  ShieldCheck,
  Skull,
  TerminalSquare,
  TimerReset,
  Timer,
  Send,
  HelpCircle,
  KeyRound,
  Users,
  Zap,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type ElementType } from 'react'
import { Link } from 'react-router-dom'
import { ChaosSwitchCard } from '../components/admin/ChaosSwitchCard'
import { ThreatAlertMonitor } from '../components/admin/ThreatAlertMonitor'
import { InlineError, Spinner, VerdictStamp } from '../components/ui'
import { EmployeeWorkspace } from './EmployeeWorkspace'
import { useAuth } from '../context/AuthContext'
import { useTelemetry } from '../context/TelemetryContext'
import { api } from '../lib/api'
import { cn, formatMs, formatRelative, formatUtc } from '../lib/utils'
import type {
  ExperimentMode,
  ExperimentSummary,
  NotificationRecord,
  ScheduledRevocationState,
  SecurityMode,
  SubjectState,
} from '../types/telemetry'

const SCHEDULE_PRESETS: Array<{ label: string; seconds: number }> = [
  { label: '15s (Demo)', seconds: 15 },
  { label: '1 Min', seconds: 60 },
  { label: '5 Mins', seconds: 300 },
  { label: '1 Hour', seconds: 3600 },
]

function countdownLabel(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  return [hours, minutes, seconds].map((value) => String(value).padStart(2, '0')).join(':')
}

interface QuickAction {
  id: string
  title: string
  description: string
  outcome: string
  icon: ElementType
  mode: ExperimentMode
  cutoff: number
  concurrency: number
  securityMode: SecurityMode
}

const quickActions: QuickAction[] = [
  {
    id: 'standard',
    title: 'Standard Revocation',
    description: 'Strict RLS · 1.5s cutoff · canary proof',
    outcome: 'Expected PASS',
    icon: ShieldCheck,
    mode: 'standard',
    cutoff: 1.5,
    concurrency: 5,
    securityMode: 'strict_rls',
  },
  {
    id: 'chaos',
    title: 'Chaos Leak Demo',
    description: 'Public stream · post-cutoff canary',
    outcome: 'Expected FAIL',
    icon: Zap,
    mode: 'standard',
    cutoff: 1.5,
    concurrency: 5,
    securityMode: 'vulnerable_public_stream',
  },
  {
    id: 'zombie',
    title: 'Zombie-Token Check',
    description: 'Membership 403 · global ban 401',
    outcome: '401 / 403 proof',
    icon: Skull,
    mode: 'zombie_token',
    cutoff: 1,
    concurrency: 5,
    securityMode: 'strict_rls',
  },
  {
    id: 'blast',
    title: '5-User Blast Radius',
    description: 'Concurrent sockets · p50 / p95 latency',
    outcome: 'Benchmark',
    icon: Users,
    mode: 'blast_radius',
    cutoff: 0.5,
    concurrency: 5,
    securityMode: 'strict_rls',
  },
]

const terminalStates = new Set(['FAILED', 'COMPLETED', 'VERDICT_READY'])

export function AdminDashboard() {
  const { user } = useAuth()
  const {
    health,
    apiOnline,
    connectionState,
    activeExperimentId,
    state,
    progress,
    progressLabel,
    verdict,
    notifications,
    lastTelemetryAt,
    beginExperiment,
    criticalAlert,
    alertPhase,
    cooldownSeconds,
    stopAlertLockdown,
  } = useTelemetry()

  const [experiments, setExperiments] = useState<ExperimentSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [subjects, setSubjects] = useState<SubjectState[]>([])
  const [subjectError, setSubjectError] = useState<string | null>(null)
  const [subjectBusy, setSubjectBusy] = useState<string | null>(null)
  const [dockOpen, setDockOpen] = useState(() =>
    typeof window === 'undefined' ? true : window.matchMedia('(min-width: 1280px)').matches,
  )
  const [schedule, setSchedule] = useState<ScheduledRevocationState | null>(null)
  const [scheduleBusy, setScheduleBusy] = useState(false)
  const [scheduleError, setScheduleError] = useState<string | null>(null)
  const [customDelay, setCustomDelay] = useState('30')
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [directives, setDirectives] = useState<Array<Record<string, unknown>>>([])
  const [directiveDraft, setDirectiveDraft] = useState('')
  const [directiveBusy, setDirectiveBusy] = useState(false)
  const [directiveError, setDirectiveError] = useState<string | null>(null)
  const [canaryInput, setCanaryInput] = useState('')
  const [canaryBusy, setCanaryBusy] = useState(false)
  const [canaryResult, setCanaryResult] = useState<string | null>(null)
  const [canaryError, setCanaryError] = useState<string | null>(null)

  const running =
    activeExperimentId !== null && !verdict && !terminalStates.has(state) && state !== 'IDLE'

  const loadExperiments = useCallback(async () => {
    try {
      const response = await api.listExperiments(40)
      setExperiments(response.experiments)
      setLoadError(null)
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not load experiments.')
    } finally {
      setLoading(false)
    }
  }, [])

  const loadSubjects = useCallback(async () => {
    try {
      const response = await api.listSubjects()
      setSubjects(response.subjects)
      setSubjectError(null)
    } catch (error) {
      setSubjectError(
        error instanceof Error ? error.message : 'Could not read subject state.',
      )
    }
  }, [])

  useEffect(() => {
    void loadExperiments()
    void loadSubjects()
    const timer = window.setInterval(() => {
      void loadExperiments()
      void loadSubjects()
    }, 15000)
    return () => window.clearInterval(timer)
  }, [loadExperiments, loadSubjects])

  useEffect(() => {
    if (state === 'COMPLETED' || state === 'VERDICT_READY' || verdict) {
      void loadExperiments()
      void loadSubjects()
    }
  }, [state, verdict, loadExperiments, loadSubjects])

  const loadSchedule = useCallback(async () => {
    try {
      const next = await api.getScheduledRevocation()
      setSchedule(next.active ? next : null)
    } catch {
      // The controller may be offline; the connection pill shows it.
    }
  }, [])

  const loadDirectives = useCallback(async () => {
    try {
      const response = await api.listCloudMessages(60)
      const rows = (response.messages || []).filter((row) => {
        const code = String(row.message_code || '')
        return ['EMP_QUERY', 'ADMIN_DIRECTIVE', 'ADMIN_REPLY'].includes(code)
      })
      setDirectives(rows.slice(0, 24))
    } catch {
      // Keep the last thread on a transient error.
    }
  }, [])

  useEffect(() => {
    void loadSchedule()
    void loadDirectives()
    const timer = window.setInterval(() => {
      void loadSchedule()
      void loadDirectives()
    }, 4000)
    return () => window.clearInterval(timer)
  }, [loadSchedule, loadDirectives])

  const scheduleActive = Boolean(schedule?.active && schedule.deadline)
  const remainingMs = schedule?.deadline
    ? Math.max(0, new Date(schedule.deadline).getTime() - nowMs)
    : 0

  useEffect(() => {
    if (!scheduleActive) return
    setNowMs(Date.now())
    const timer = window.setInterval(() => setNowMs(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [scheduleActive])

  useEffect(() => {
    if (!scheduleActive || remainingMs > 0) return
    const timer = window.setTimeout(() => {
      void loadSubjects()
      void loadSchedule()
    }, 1800)
    return () => window.clearTimeout(timer)
  }, [scheduleActive, remainingMs, loadSubjects, loadSchedule])

  const armSchedule = async (seconds: number) => {
    if (!Number.isFinite(seconds) || seconds <= 0) {
      setScheduleError('Enter a positive number of seconds.')
      return
    }
    setScheduleBusy(true)
    setScheduleError(null)
    try {
      const response = await api.scheduleRevocation('alice@revokelab.test', seconds)
      setSchedule(response)
      setNowMs(Date.now())
    } catch (error) {
      setScheduleError(error instanceof Error ? error.message : 'Could not arm the timer.')
    } finally {
      setScheduleBusy(false)
    }
  }

  const cancelSchedule = async () => {
    setScheduleBusy(true)
    setScheduleError(null)
    try {
      await api.cancelScheduledRevocation()
      setSchedule(null)
    } catch (error) {
      setScheduleError(error instanceof Error ? error.message : 'Could not cancel the timer.')
    } finally {
      setScheduleBusy(false)
    }
  }

  const sendDirective = async () => {
    const content = directiveDraft.trim()
    if (!content || directiveBusy) return
    setDirectiveBusy(true)
    setDirectiveError(null)
    try {
      await api.sendCloudMessage(content, 'ADMIN_DIRECTIVE', 'admin@revokelab.test')
      setDirectiveDraft('')
      await loadDirectives()
    } catch (error) {
      setDirectiveError(error instanceof Error ? error.message : 'Could not send the directive.')
    } finally {
      setDirectiveBusy(false)
    }
  }

  const injectCanary = async () => {
    if (canaryBusy) return
    setCanaryBusy(true)
    setCanaryError(null)
    try {
      const response = await api.injectCanary(canaryInput.trim() || undefined)
      setCanaryResult(response.canary_code)
      setCanaryInput('')
    } catch (error) {
      setCanaryError(error instanceof Error ? error.message : 'Could not inject the canary.')
    } finally {
      setCanaryBusy(false)
    }
  }

  const completed = experiments.filter((run) => run.status === 'completed')
  const passes = completed.filter((run) => run.verdict === 'PASS').length
  const passRate = completed.length ? Math.round((passes / completed.length) * 100) : null
  const deltas = completed
    .map((run) => Number(run.total_delta_ms))
    .filter((value) => Number.isFinite(value) && value > 0)
  const averageDelta = deltas.length
    ? deltas.reduce((sum, value) => sum + value, 0) / deltas.length
    : null
  const mode = health?.cloud.enforcement_mode

  const launch = async (action: QuickAction) => {
    if (busyAction || running) return
    setBusyAction(action.id)
    setActionError(null)
    try {
      const response = await api.runExperiment({
        mode: action.mode,
        cutoff_seconds: action.cutoff,
        concurrency: action.concurrency,
        security_mode: action.securityMode,
      })
      beginExperiment(response.experiment_id)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'The run was rejected.')
    } finally {
      setBusyAction(null)
    }
  }

  const subjectAction = async (subject: SubjectState, action: 'revoke' | 'restore') => {
    const key = `${subject.id}:${action}`
    setSubjectBusy(key)
    setSubjectError(null)
    try {
      const updated = await api.setMemberStatus(
        subject.email,
        action === 'revoke' ? 'revoked' : 'active',
      )
      setSubjects((previous) =>
        previous.map((item) =>
          item.id === subject.id
            ? {
                ...item,
                status: updated.status,
                revoked_at: updated.revoked_at,
              }
            : item,
        ),
      )
      await loadSubjects()
    } catch (error) {
      setSubjectError(error instanceof Error ? error.message : 'The subject action failed.')
    } finally {
      setSubjectBusy(null)
    }
  }

  const feed = useMemo(() => {
    const merged: NotificationRecord[] = []
    const seen = new Set<string>()
    const add = (notice: NotificationRecord) => {
      if (!notice?.text) return
      const key = `${notice.type}|${notice.created_at}|${notice.text}`
      if (seen.has(key)) return
      seen.add(key)
      merged.push(notice)
    }
    for (const notice of notifications) add(notice)
    for (const run of experiments) {
      for (const notice of run.notifications || []) add(notice)
    }
    return merged
      .filter((notice) => Number.isFinite(new Date(notice.created_at).getTime()))
      .sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      )
      .slice(0, 8)
  }, [experiments, notifications])

  const lockdownSource = criticalAlert
    ? criticalAlert.actor_type === 'EMPLOYEE'
      ? `EMPLOYEE: ${criticalAlert.user_email} · ${criticalAlert.location || 'Internal Network'}`
      : `EXTERNAL IP: ${criticalAlert.ip_address} · ${criticalAlert.location || 'External Origin'}`
    : ''

  const shieldMetadata = alertPhase === 'lockdown' || alertPhase === 'cooldown'

  return (
    <div className="relative mx-auto max-w-[1580px] px-4 pb-20 pt-8 sm:px-7 lg:px-10 lg:pt-10">
      {/* 1. High-Risk Red Alert Lockdown Mode */}
      <AnimatePresence>
        {alertPhase === 'lockdown' && criticalAlert && (
          <>
            <motion.div
              key="red-lockdown-vignette"
              initial={{ opacity: 0 }}
              animate={{ opacity: [0.7, 1, 0.7] }}
              exit={{ opacity: 0 }}
              transition={{ duration: 1.25, repeat: Infinity, ease: 'easeInOut' }}
              aria-hidden="true"
              className="pointer-events-none fixed inset-0 z-[90] border-2 border-red-500/80 bg-red-950/25 shadow-[inset_0_0_160px_rgba(239,68,68,0.6)]"
            />
            <motion.div
              key="red-lockdown-banner"
              initial={{ y: -32, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: -32, opacity: 0 }}
              transition={{ duration: 0.28 }}
              role="alert"
              className="fixed inset-x-0 top-20 z-[95] flex justify-center px-4"
            >
              <div className="relative w-full max-w-[1160px] overflow-hidden rounded-xl border border-red-500/75 bg-[#1B0609]/95 px-4 py-3 shadow-[0_0_48px_rgba(239,68,68,0.55)] backdrop-blur-md">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-red-400/60 bg-red-500/25 text-red-200 animate-pulse">
                      <AlertTriangle size={16} />
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] font-bold tracking-[0.06em] text-red-100">
                          ⚠ HIGH-RISK SECURITY BREACH DETECTED — ZERO-TRUST SHIELD ACTIVE
                        </span>
                        <span className="rounded-full border border-red-400/60 bg-red-500/30 px-2.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-red-100">
                          RISK LEVEL: CRITICAL
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-[10px] text-red-200/85">
                        {lockdownSource} · {criticalAlert.attempt_count} attempts in 30s
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={stopAlertLockdown}
                    className="rounded-lg border border-red-400/60 bg-red-500/25 px-3.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-red-100 transition-colors hover:bg-red-500/45"
                  >
                    ■ Stop Alert
                  </button>
                </div>
              </div>
            </motion.div>

            {/* 2. Floating Bottom-Center STOP ALERT Button */}
            <motion.button
              key="floating-stop-alert"
              type="button"
              initial={{ y: 28, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 28, opacity: 0 }}
              transition={{ duration: 0.28 }}
              onClick={stopAlertLockdown}
              className="fixed bottom-6 left-1/2 z-[98] -translate-x-1/2 animate-pulse rounded-full border-2 border-red-400/85 bg-[#190609]/95 px-7 py-3.5 font-mono text-[12px] font-bold uppercase tracking-[0.18em] text-red-100 shadow-[0_0_40px_rgba(239,68,68,0.65)] backdrop-blur-md transition-transform hover:scale-105 hover:bg-red-600/90"
            >
              ■ STOP ALERT
            </motion.button>
          </>
        )}

        {/* 3. 5-Second Blue Safety Cooldown Transition */}
        {alertPhase === 'cooldown' && (
          <>
            <motion.div
              key="blue-cooldown-vignette"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.4 }}
              aria-hidden="true"
              className="pointer-events-none fixed inset-0 z-[90] border-2 border-sky-400/55 bg-sky-950/20 shadow-[inset_0_0_140px_rgba(14,165,233,0.42)]"
            />
            <motion.div
              key="blue-cooldown-banner"
              initial={{ y: -24, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: -24, opacity: 0 }}
              transition={{ duration: 0.3 }}
              role="status"
              className="fixed inset-x-0 top-20 z-[95] flex justify-center px-4"
            >
              <div className="relative w-full max-w-[920px] overflow-hidden rounded-xl border border-sky-400/55 bg-[#071826]/95 px-5 py-3 shadow-[0_0_36px_rgba(2,132,199,0.4)] backdrop-blur-md">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-mono text-[11px] font-semibold tracking-[0.08em] text-sky-100">
                    🛡 SYSTEM SECURING — METADATA RESTORING IN {cooldownSeconds}s...
                  </span>
                  <span className="rounded-full border border-sky-400/40 bg-sky-500/20 px-2.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.14em] text-sky-200">
                    SAFETY COOLDOWN · {cooldownSeconds}s
                  </span>
                </div>
                <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-sky-950/80">
                  <div
                    className="h-full rounded-full bg-[#0ea5e9] transition-[width] duration-700 ease-linear"
                    style={{ width: `${(cooldownSeconds / 5) * 100}%` }}
                  />
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      <div className="mb-7 flex flex-wrap items-end justify-between gap-5">
        <div>
          <p className="font-mono text-[9px] uppercase tracking-[0.28em] text-[#E5A93C]/60">
            {user?.name || 'Administrator'} / command plane
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-x-5 gap-y-2">
            <h1 className="font-display text-4xl font-bold tracking-[-0.055em] text-white sm:text-5xl">
              Admin Dashboard
            </h1>
            <span className="editorial-script mb-1 text-3xl text-[#E5A93C]/85 sm:text-4xl">
              Command the proof.
            </span>
          </div>
          <p className="mt-4 max-w-xl text-xs leading-6 text-[#94A3B8]">
            Run the four verification paths, control the cloud contract, and change
            subject access without leaving the command plane.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-2 rounded-full border border-white/[0.08] bg-black/20 px-3 py-2 font-mono text-[8px] uppercase tracking-[0.14em] text-white/35">
            <RadioTower
              size={11}
              className={connectionState === 'live' ? 'text-emerald-300/65' : 'text-rose-300/65'}
            />
            WS {connectionState}
          </span>
          <span className="flex items-center gap-2 rounded-full border border-white/[0.08] bg-black/20 px-3 py-2 font-mono text-[8px] uppercase tracking-[0.14em] text-white/35">
            <Cloud
              size={11}
              className={health?.cloud.connected ? 'text-emerald-300/65' : 'text-rose-300/65'}
            />
            {apiOnline ? `${Math.round(health?.cloud.latency_ms ?? 0)} ms` : 'offline'}
          </span>
          <button
            type="button"
            onClick={() => setDockOpen((value) => !value)}
            className={cn(
              'flex items-center gap-1.5 rounded-full border px-3 py-2 font-mono text-[8px] uppercase tracking-[0.13em] transition-colors',
              dockOpen
                ? 'border-[#E5A93C]/30 bg-[#E5A93C]/10 text-[#E5A93C]'
                : 'border-white/[0.08] bg-black/20 text-white/40 hover:text-white/65',
            )}
          >
            {dockOpen ? <PanelRightClose size={12} /> : <PanelRightOpen size={12} />}
            Live Employee Preview
          </button>
          <Link to="/workspace" className="ghost-button !px-4 !py-2">
            Open Full Employee Workspace
            <ArrowUpRight size={11} />
          </Link>
          <Link to="/admin" className="ghost-button !px-4 !py-2">
            <TerminalSquare size={13} />
            Deep X-Ray
            <ArrowUpRight size={11} />
          </Link>
        </div>
      </div>

      <div className={cn(dockOpen && 'xl:grid xl:grid-cols-[62fr_38fr] xl:items-start xl:gap-4')}>
        <div className="min-w-0">
      {loadError && <div className="mb-4"><InlineError message={loadError} /></div>}

      {/* Sensitive Telemetry Shielded During Lockdown & Cooldown */}
      <div className="relative">
        {shieldMetadata && (
          <div className="absolute inset-0 z-20 flex items-center justify-center rounded-[16px] border border-white/10 bg-[#06090D]/55 backdrop-blur-md">
            <div className="rounded-xl border border-white/15 bg-black/75 px-5 py-3 text-center shadow-2xl">
              <p
                className={cn(
                  'font-mono text-[11px] font-semibold uppercase tracking-[0.16em]',
                  alertPhase === 'cooldown' ? 'text-sky-300' : 'text-rose-300',
                )}
              >
                {alertPhase === 'cooldown'
                  ? `[METADATA SHIELDED — RESTORING IN ${cooldownSeconds}s]`
                  : '[METADATA HIDDEN — ACTIVE LOCKDOWN]'}
              </p>
              <p className="mt-1 font-mono text-[9px] text-white/45">
                Live telemetry, user identities, and audit tables are masked until clearance.
              </p>
            </div>
          </div>
        )}
        <div
          className={cn(
            'transition-all duration-300',
            shieldMetadata && 'pointer-events-none select-none opacity-45 blur-md',
          )}
        >
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          label="Total experiments"
          value={loading ? '—' : String(completed.length).padStart(2, '0')}
          detail="Completed forensic runs"
          icon={Activity}
        />
        <Kpi
          label="Overall pass rate"
          value={loading ? '—' : passRate === null ? '—' : `${passRate}%`}
          detail={`${passes} of ${completed.length} strict proofs`}
          icon={BadgeCheck}
          accent
        />
        <Kpi
          label="Average Δt"
          value={loading ? '—' : formatMs(averageDelta)}
          detail="Revocation to evidence"
          icon={Gauge}
        />
        <Kpi
          label="Cloud mode"
          value={mode ?? '—'}
          detail={health?.cloud.connected ? 'Supabase live' : 'Cloud unreachable'}
          icon={Cloud}
          danger={mode === 'vulnerable_public_stream'}
        />
      </div>

      {activeExperimentId !== null && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="mt-4 overflow-hidden rounded-2xl border border-emerald-400/14 bg-emerald-400/[0.025] px-4 py-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <span className="flex items-center gap-2 font-mono text-[8px] uppercase tracking-[0.16em] text-emerald-300/70">
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    running ? 'animate-pulse bg-emerald-400' : 'bg-emerald-400/45',
                  )}
                />
                Experiment #{activeExperimentId}
              </span>
              <span className="font-mono text-[8px] uppercase tracking-[0.13em] text-white/30">
                {state.replaceAll('_', ' ')}
              </span>
              <span className="font-mono text-[8px] uppercase tracking-[0.13em] text-white/22">
                {progressLabel}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span className="font-mono text-[9px] text-[#E5A93C]">{Math.round(progress)}%</span>
              <VerdictStamp
                verdict={verdict?.verdict ?? null}
                compact
                pendingLabel={running ? 'IN PROGRESS' : 'IDLE'}
              />
              {!running && (
                <Link
                  to="/simulator"
                  className="flex items-center gap-1 font-mono text-[8px] uppercase tracking-[0.12em] text-white/35 hover:text-white/65"
                >
                  Open view <ArrowRight size={10} />
                </Link>
              )}
            </div>
          </div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[0.055]">
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-[#E5A93C] to-emerald-400"
              animate={{ width: `${progress}%` }}
              transition={{ duration: 0.3 }}
            />
          </div>
        </motion.div>
      )}

      <div className="mt-4 grid grid-cols-12 gap-4">
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="panel col-span-12 overflow-hidden p-5 sm:p-6 lg:col-span-8"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="font-mono text-[9px] uppercase tracking-[0.24em] text-[#E5A93C]/60">
                Quick actions / one click
              </p>
              <h2 className="mt-2 font-display text-2xl font-bold tracking-[-0.03em] text-white">
                Verification launchers
              </h2>
            </div>
            <span className="flex items-center gap-1.5 rounded-full border border-white/[0.07] bg-black/15 px-2.5 py-1.5 font-mono text-[8px] uppercase tracking-[0.12em] text-white/30">
              <Play size={9} /> Live cloud runs
            </span>
          </div>

          <div className="mt-5 grid gap-2 sm:grid-cols-2">
            {quickActions.map((action) => {
              const Icon = action.icon
              const busy = busyAction === action.id
              return (
                <button
                  key={action.id}
                  type="button"
                  disabled={Boolean(busyAction) || running}
                  onClick={() => void launch(action)}
                  className="group relative overflow-hidden rounded-xl border border-white/[0.07] bg-black/15 p-4 text-left transition-colors hover:border-[#E5A93C]/20 hover:bg-[#E5A93C]/[0.025] disabled:opacity-45"
                >
                  <span className="flex items-start justify-between gap-3">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.07] bg-white/[0.02] text-white/35 transition-colors group-hover:border-[#E5A93C]/20 group-hover:text-[#E5A93C]">
                      {busy ? (
                        <LoaderCircle size={14} className="animate-spin text-[#E5A93C]" />
                      ) : (
                        <Icon size={14} />
                      )}
                    </span>
                    <span
                      className={cn(
                        'rounded-full border px-2 py-1 font-mono text-[6px] uppercase tracking-[0.1em]',
                        action.id === 'chaos'
                          ? 'border-rose-400/20 bg-rose-400/[0.05] text-rose-300/70'
                          : 'border-emerald-400/15 bg-emerald-400/[0.035] text-emerald-300/60',
                      )}
                    >
                      {action.outcome}
                    </span>
                  </span>
                  <span className="mt-4 block text-[12px] font-semibold text-white/75">
                    {action.title}
                  </span>
                  <span className="mt-1 block font-mono text-[7px] uppercase leading-4 tracking-[0.1em] text-white/22">
                    {action.description}
                  </span>
                  <span className="mt-3 flex items-center justify-between border-t border-white/[0.055] pt-2.5 font-mono text-[7px] uppercase tracking-[0.12em] text-white/22">
                    {busy ? 'Arming run' : `mode ${action.mode}`}
                    <ArrowRight
                      size={10}
                      className="transition-transform group-hover:translate-x-0.5 group-hover:text-[#E5A93C]"
                    />
                  </span>
                </button>
              )
            })}
          </div>

          {actionError && <div className="mt-4"><InlineError message={actionError} /></div>}
          <p className="mt-4 flex items-center gap-2 font-mono text-[7px] uppercase tracking-[0.13em] text-white/18">
            <TimerReset size={10} /> The controller holds one run lock. Buttons unlock after a verdict.
          </p>
        </motion.section>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.05 }}
          className="col-span-12 lg:col-span-4"
        >
          <ChaosSwitchCard compact />
        </motion.div>

        <motion.section
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-60px' }}
          transition={{ duration: 0.4 }}
          className="panel col-span-12 self-start overflow-hidden lg:col-span-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.055] px-5 py-4">
            <div>
              <p className="flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.24em] text-[#E5A93C]/60">
                <Timer size={11} /> Scheduled access revocation
              </p>
              <h2 className="mt-1.5 font-display text-xl font-bold tracking-[-0.03em] text-white">
                Revocation Timer
              </h2>
            </div>
            <span
              className={cn(
                'flex items-center gap-2 rounded-full border px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em]',
                scheduleActive
                  ? 'border-amber-500/40 bg-amber-500/10 text-[#E5A93C]'
                  : 'border-white/[0.08] bg-black/20 text-white/35',
              )}
            >
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  scheduleActive ? 'animate-pulse bg-amber-400' : 'bg-white/25',
                )}
              />
              {scheduleActive ? countdownLabel(remainingMs) : 'Armed: idle'}
            </span>
          </div>

          <div className="p-4 sm:p-5">
            <p className="font-mono text-[7px] uppercase tracking-[0.14em] text-white/25">
              Quick presets · auto-revoke alice@revokelab.test
            </p>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {SCHEDULE_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  disabled={scheduleBusy}
                  onClick={() => void armSchedule(preset.seconds)}
                  className="rounded-full border border-[#E5A93C]/25 bg-[#E5A93C]/[0.06] px-3 py-1.5 font-mono text-[8px] uppercase tracking-[0.1em] text-[#E5A93C]/85 transition-colors hover:bg-[#E5A93C]/15 disabled:opacity-45"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <form
              onSubmit={(event) => {
                event.preventDefault()
                void armSchedule(Number(customDelay))
              }}
              className="mt-3 flex flex-wrap items-center gap-2"
            >
              <label className="input-shell flex-1 !py-2">
                <KeyRound size={11} />
                <input
                  type="number"
                  min={1}
                  max={86400}
                  value={customDelay}
                  onChange={(event) => setCustomDelay(event.target.value)}
                  placeholder="Custom seconds"
                  className="min-w-0 flex-1 bg-transparent text-[11px] text-white/70 outline-none placeholder:text-white/20"
                />
              </label>
              <button
                type="submit"
                disabled={scheduleBusy}
                className="gold-button !px-4 !py-2 !text-[9px] uppercase tracking-[0.1em]"
              >
                {scheduleBusy ? <LoaderCircle size={11} className="animate-spin" /> : <Timer size={11} />}
                Arm Timer
              </button>
              {scheduleActive && (
                <button
                  type="button"
                  disabled={scheduleBusy}
                  onClick={() => void cancelSchedule()}
                  className="ghost-button !px-3.5 !py-2 !text-[9px] uppercase tracking-[0.1em]"
                >
                  Cancel
                </button>
              )}
            </form>

            {scheduleError && <div className="mt-3"><InlineError message={scheduleError} /></div>}

            <div className="mt-4 border-t border-white/[0.055] pt-4">
              <p className="flex items-center gap-2 font-mono text-[8px] uppercase tracking-[0.16em] text-emerald-300/55">
                <KeyRound size={11} /> Manual canary watermark injector
              </p>
              <form
                onSubmit={(event) => {
                  event.preventDefault()
                  void injectCanary()
                }}
                className="mt-2.5 flex flex-wrap items-center gap-2"
              >
                <input
                  value={canaryInput}
                  onChange={(event) => setCanaryInput(event.target.value)}
                  placeholder="CANARY-CUSTOM-CODE (optional)"
                  className="min-w-0 flex-1 rounded-xl border border-white/[0.08] bg-black/25 px-3 py-2 font-mono text-[10px] text-white/70 outline-none placeholder:text-white/20 focus:border-[#E5A93C]/35"
                />
                <button
                  type="submit"
                  disabled={canaryBusy}
                  className="ghost-button !px-3.5 !py-2 !text-[9px] uppercase tracking-[0.1em]"
                >
                  {canaryBusy ? <LoaderCircle size={11} className="animate-spin" /> : null}
                  Inject Canary
                </button>
              </form>
              {canaryResult && (
                <p className="mt-2 break-all font-mono text-[8px] uppercase tracking-[0.1em] text-emerald-300/75">
                  Injected · {canaryResult}
                </p>
              )}
              {canaryError && <div className="mt-3"><InlineError message={canaryError} /></div>}
            </div>
          </div>
        </motion.section>

        <motion.section
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-60px' }}
          transition={{ duration: 0.4, delay: 0.05 }}
          className="panel col-span-12 self-start overflow-hidden lg:col-span-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.055] px-5 py-4">
            <div>
              <p className="flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.24em] text-emerald-300/55">
                <HelpCircle size={11} /> Admin ↔ Employee escalations
              </p>
              <h2 className="mt-1.5 font-display text-xl font-bold tracking-[-0.03em] text-white">
                Live Q&amp;A Console
              </h2>
            </div>
            <span className="font-mono text-[8px] uppercase tracking-[0.12em] text-white/25">
              {directives.length} messages
            </span>
          </div>

          <div className="p-4 sm:p-5">
            <div className="max-h-[210px] space-y-1.5 overflow-y-auto" data-lenis-prevent>
              {directives.length === 0 ? (
                <p className="rounded-xl border border-dashed border-white/[0.08] px-3 py-4 text-[10px] leading-4 text-white/30">
                  No employee questions yet. Directives you send here appear in Alice&apos;s Admin Escalation Desk.
                </p>
              ) : (
                directives
                  .slice()
                  .reverse()
                  .map((row) => {
                    const code = String(row.message_code || '')
                    const fromAdmin = code !== 'EMP_QUERY'
                    return (
                      <div
                        key={`${String(row.id)}`}
                        className={cn(
                          'rounded-xl border px-3 py-2',
                          fromAdmin
                            ? 'border-[#E5A93C]/20 bg-[#E5A93C]/[0.05]'
                            : 'border-emerald-400/15 bg-emerald-400/[0.04]',
                        )}
                      >
                        <p className="flex items-center justify-between gap-2 font-mono text-[7px] uppercase tracking-[0.12em] text-white/30">
                          <span>{fromAdmin ? 'Admin directive' : 'Employee query'}</span>
                          <span>{formatUtc(String(row.created_at || ''), false)}</span>
                        </p>
                        <p className="mt-1 text-[10px] leading-4 text-white/55">
                          {String(row.content || '').replace('[EMP_QUERY] ', '')}
                        </p>
                      </div>
                    )
                  })
              )}
            </div>

            <form
              onSubmit={(event) => {
                event.preventDefault()
                void sendDirective()
              }}
              className="mt-3 flex flex-col gap-2"
            >
              <div className="flex flex-wrap gap-1.5">
                {['Confirm key rotation status before cutoff', 'Acknowledge revocation window in 5 minutes'].map(
                  (directive) => (
                    <button
                      key={directive}
                      type="button"
                      onClick={() => setDirectiveDraft(directive)}
                      className="rounded-full border border-white/10 px-2 py-1 font-mono text-[7px] text-white/40 hover:text-white/70"
                    >
                      {directive}
                    </button>
                  ),
                )}
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  value={directiveDraft}
                  onChange={(event) => setDirectiveDraft(event.target.value)}
                  placeholder="Send a directive or compliance question to Alice…"
                  className="min-w-0 flex-1 rounded-xl border border-white/[0.08] bg-black/25 px-3 py-2.5 text-[11px] text-white/70 outline-none placeholder:text-white/20 focus:border-[#E5A93C]/35"
                />
                <button
                  type="submit"
                  disabled={directiveBusy || !directiveDraft.trim()}
                  className="gold-button !px-4 !py-2.5 !text-[9px] uppercase tracking-[0.1em]"
                >
                  {directiveBusy ? <LoaderCircle size={11} className="animate-spin" /> : <Send size={11} />}
                  Send Directive
                </button>
              </div>
            </form>
            {directiveError && <div className="mt-3"><InlineError message={directiveError} /></div>}
          </div>
        </motion.section>

        <motion.section
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-60px' }}
          transition={{ duration: 0.4 }}
          className="panel col-span-12 self-start overflow-hidden lg:col-span-7"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.055] px-5 py-4">
            <div>
              <p className="font-mono text-[9px] uppercase tracking-[0.24em] text-emerald-300/55">
                Live Supabase membership
              </p>
              <h2 className="mt-1.5 font-display text-xl font-bold tracking-[-0.03em] text-white">
                Active Test Subjects
              </h2>
            </div>
            <button
              type="button"
              onClick={() => void loadSubjects()}
              className="flex items-center gap-1.5 rounded-full border border-white/[0.07] px-2.5 py-1.5 font-mono text-[8px] uppercase tracking-[0.12em] text-white/30 hover:text-white/60"
            >
              <RefreshCw size={10} /> Refresh
            </button>
          </div>

          <div className="p-3 sm:p-4">
            {subjectError && <div className="mb-3"><InlineError message={subjectError} /></div>}
            {subjects.length === 0 ? (
              <div className="flex min-h-[180px] flex-col items-center justify-center gap-2 text-center">
                {subjectError ? null : <Spinner className="text-[#E5A93C]" />}
                <p className="font-mono text-[8px] uppercase tracking-[0.16em] text-white/25">
                  {subjectError ? 'Subject state unavailable' : 'Reading live memberships'}
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {subjects.map((subject) => {
                  const revoked = subject.status === 'revoked'
                  const action = revoked ? 'restore' : 'revoke'
                  const busy = subjectBusy === `${subject.id}:${action}`
                  return (
                    <div
                      key={subject.id}
                      className={cn(
                        'flex flex-wrap items-center gap-3 rounded-xl border px-3.5 py-3',
                        revoked
                          ? 'border-rose-400/18 bg-rose-400/[0.035]'
                          : 'border-emerald-400/12 bg-emerald-400/[0.025]',
                      )}
                    >
                      <span
                        className={cn(
                          'flex h-9 w-9 shrink-0 items-center justify-center rounded-full border font-mono text-[11px]',
                          revoked
                            ? 'border-rose-400/20 text-rose-300/80'
                            : 'border-emerald-400/20 text-emerald-300/80',
                        )}
                      >
                        {subject.id === 'alice' ? 'A' : 'B'}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-white/75">
                          {subject.label}
                          <span className="font-mono text-[7px] uppercase tracking-[0.12em] text-white/25">
                            {subject.role}
                          </span>
                        </p>
                        <p className="mt-1 truncate font-mono text-[8px] text-white/28">
                          {subject.email}
                        </p>
                        <p className="mt-1 font-mono text-[7px] uppercase tracking-[0.1em] text-white/18">
                          revoked_at · {subject.revoked_at ? formatUtc(subject.revoked_at) : 'none'}
                        </p>
                      </div>
                      <span
                        className={cn(
                          'rounded-full border px-2.5 py-1 font-mono text-[7px] uppercase tracking-[0.14em]',
                          revoked
                            ? 'border-rose-400/25 bg-rose-400/[0.075] text-rose-300'
                            : 'border-emerald-400/22 bg-emerald-400/[0.06] text-emerald-300/85',
                        )}
                      >
                        {revoked ? 'REVOKED' : 'ACTIVE'}
                      </span>
                      <button
                        type="button"
                        disabled={Boolean(subjectBusy)}
                        onClick={() => void subjectAction(subject, action)}
                        className={cn(
                          'flex items-center gap-1.5 rounded-lg border px-3 py-2 font-mono text-[7px] uppercase tracking-[0.12em] transition-colors',
                          revoked
                            ? 'border-emerald-400/20 bg-emerald-400/[0.055] text-emerald-300/80 hover:bg-emerald-400/10'
                            : 'border-rose-400/20 bg-rose-400/[0.055] text-rose-300/80 hover:bg-rose-400/10',
                        )}
                      >
                        {busy && <LoaderCircle size={10} className="animate-spin" />}
                        {revoked ? 'Undo Revoke (Restore)' : 'Revoke Now'}
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
            <p className="mt-3 border-t border-white/[0.055] pt-3 font-mono text-[7px] uppercase tracking-[0.12em] leading-4 text-white/18">
              Direct controller action. Restore both subjects after a manual test.
            </p>
          </div>
        </motion.section>

        <motion.section
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-60px' }}
          transition={{ duration: 0.4, delay: 0.05 }}
          className="panel col-span-12 self-start overflow-hidden lg:col-span-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.055] px-5 py-4">
            <div>
              <p className="font-mono text-[9px] uppercase tracking-[0.24em] text-[#E5A93C]/60">
                Compliance feed
              </p>
              <h2 className="mt-1.5 font-display text-xl font-bold tracking-[-0.03em] text-white">
                Timestamped Alerts
              </h2>
            </div>
            <span className="font-mono text-[8px] uppercase tracking-[0.12em] text-white/22">
              {formatRelative(lastTelemetryAt)}
            </span>
          </div>

          <div className="max-h-[430px] space-y-2 overflow-y-auto p-3 sm:p-4" data-lenis-prevent>
            {feed.length === 0 ? (
              <div className="flex min-h-[210px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.07] text-center">
                <RadioTower size={17} className="text-white/20" />
                <p className="text-[11px] text-white/45">No notices yet</p>
                <p className="max-w-[220px] text-[9px] leading-4 text-white/22">
                  Run an experiment to collect administrator and user notices.
                </p>
              </div>
            ) : (
              feed.map((notice) => {
                const admin = notice.type === 'admin_notification'
                const critical = notice.severity === 'critical' || notice.severity === 'warning'
                return (
                  <div
                    key={`${notice.type}-${notice.created_at}-${notice.text}`}
                    className={cn(
                      'rounded-xl border p-3.5',
                      admin
                        ? critical
                          ? 'border-rose-400/18 bg-rose-400/[0.035]'
                          : 'border-[#E5A93C]/14 bg-[#E5A93C]/[0.025]'
                        : 'border-emerald-400/12 bg-emerald-400/[0.02]',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={cn(
                          'font-mono text-[7px] uppercase tracking-[0.14em]',
                          admin
                            ? critical
                              ? 'text-rose-300/75'
                              : 'text-[#E5A93C]/70'
                            : 'text-emerald-300/65',
                        )}
                      >
                        {admin ? 'Administrator' : 'Target user'}
                      </span>
                      <span className="font-mono text-[7px] text-white/22">
                        {formatUtc(notice.created_at, false)}
                      </span>
                    </div>
                    <p className="mt-2 line-clamp-3 text-[10px] leading-5 text-white/55">
                      {notice.text}
                    </p>
                    <p className="mt-2 font-mono text-[7px] uppercase tracking-[0.1em] text-white/20">
                      {String(notice.target || '')} · {notice.severity}
                    </p>
                  </div>
                )
              })
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.055] px-4 py-3">
            <Link to="/simulator" className="admin-feed-link">
              <RadioTower size={10} /> Split-Brain
            </Link>
            <Link to="/admin" className="admin-feed-link">
              <TerminalSquare size={10} /> Backend X-Ray
            </Link>
            <Link to="/reports" className="admin-feed-link">
              <FileSearch size={10} /> Certificates
            </Link>
          </div>
        </motion.section>
      </div>
        </div>
      </div>

      {/* Threat Monitor remains crisp & unblurred during lockdown */}
      <div className="mt-4">
        <ThreatAlertMonitor />
      </div>
        </div>

        {dockOpen && (
          <aside
            style={{ position: 'sticky', top: '6rem' }}
            className="panel relative mt-4 overflow-hidden xl:mt-0"
          >
            {shieldMetadata && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#06090D]/60 backdrop-blur-md">
                <p
                  className={cn(
                    'rounded-lg border border-white/15 bg-black/80 px-4 py-2 font-mono text-[10px] uppercase tracking-[0.14em]',
                    alertPhase === 'cooldown' ? 'text-sky-300' : 'text-rose-300',
                  )}
                >
                  {alertPhase === 'cooldown'
                    ? `[METADATA SHIELDED — ${cooldownSeconds}s]`
                    : '[METADATA HIDDEN — ACTIVE LOCKDOWN]'}
                </p>
              </div>
            )}
            <div className="border-b border-white/[0.06] px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="font-mono text-[7px] uppercase tracking-[0.2em] text-emerald-300/55">
                    Embedded live employee
                  </p>
                  <p className="mt-1 text-[11px] font-semibold text-white/70">Alice · Project Alpha</p>
                </div>
                <span className="flex items-center gap-1.5 rounded-full border border-emerald-400/20 bg-emerald-400/[0.05] px-2.5 py-1 font-mono text-[7px] uppercase tracking-[0.12em] text-emerald-300/70">
                  <RadioTower size={9} /> live
                </span>
              </div>
              <p className="mt-2 rounded-lg border border-rose-400/35 bg-rose-500/10 px-2.5 py-1.5 text-center font-mono text-[7px] font-semibold uppercase tracking-[0.1em] text-rose-200">
                VIEW-ONLY OBSERVER MODE — Admin Cannot Act as Employee
              </p>
            </div>
            <div data-dock-scroll data-lenis-prevent className="h-[calc(100svh-206px)] overflow-y-auto">
              <EmployeeWorkspace compact viewOnly />
            </div>
          </aside>
        )}
      </div>
    </div>
  )
}

function Kpi({
  label,
  value,
  detail,
  icon: Icon,
  accent = false,
  danger = false,
}: {
  label: string
  value: string
  detail: string
  icon: ElementType
  accent?: boolean
  danger?: boolean
}) {
  return (
    <div className="panel relative overflow-hidden p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="font-mono text-[7px] uppercase tracking-[0.15em] text-white/25">{label}</p>
        <Icon size={12} className="text-white/18" />
      </div>
      <p
        title={value}
        className={cn(
          'mt-4 truncate font-display font-bold tracking-[-0.04em]',
          value.length > 16 ? 'text-[16px] sm:text-[18px]' : 'text-2xl sm:text-[27px]',
          danger ? 'text-rose-300' : accent ? 'text-[#E5A93C]' : 'text-white/85',
        )}
      >
        {value}
      </p>
      <p className="mt-1 truncate font-mono text-[7px] uppercase tracking-[0.1em] text-white/20">
        {detail}
      </p>
    </div>
  )
}
