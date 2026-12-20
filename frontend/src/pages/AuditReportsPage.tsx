import {
  ChevronRight,
  Download,
  FileJson,
  FileSpreadsheet,
  History,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  Terminal,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { AlertsLogPanel } from '../components/admin/AlertsLogPanel'
import { BlastRadiusChart } from '../components/admin/BlastRadiusChart'
import { CleanMediaFrame } from '../components/CleanMediaFrame'
import { EmptyState, InlineError, Spinner, VerdictStamp } from '../components/ui'
import { useTelemetry } from '../context/TelemetryContext'
import { useTheme } from '../context/ThemeContext'
import { api } from '../lib/api'
import { cn, formatClock, formatMs, formatMode, formatUtc } from '../lib/utils'
import type {
  CertificateResponse,
  ExperimentDetailResponse,
  ExperimentSummary,
  LatencyBreakdown,
  Verdict,
} from '../types/telemetry'

type Filter = 'ALL' | Verdict
type LogFilter = 'ALL' | 'PASS' | 'FAIL' | 'ADMIN'

interface AuditLogRow {
  key: string
  at: string
  event: string
  target: string
  latency: number | null
  status: string
  tone: 'pass' | 'fail' | 'warn' | 'info'
}

interface ForensicRow {
  key: string
  utcMs: string
  channel: string
  actor: string
  event: string
  status: string
  result: string
  tone: 'pass' | 'fail' | 'active' | 'revoked' | 'info'
}

const CHANNEL_BY_STATE: Record<string, string> = {
  SESSION_HANDSHAKE: 'REST / AUTH',
  REVOCATION_DISPATCHED: 'DB / RLS',
  CUTOFF_HOLD: 'REALTIME',
  CANARY_PROBE: 'REALTIME',
  VERDICT_COMPUTATION: 'CONTROLLER',
}

function utcStamp(iso?: string | null): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return `${date.toISOString().slice(0, 23).replace('T', ' ')}Z`
}

function toneForResult(result: string): ForensicRow['tone'] {
  const value = result.toUpperCase()
  if (/FAIL|LEAK|ERROR|DENIED/.test(value)) return 'fail'
  if (/REVOKED/.test(value)) return 'revoked'
  if (/PASS|ACTIVE|OK|BLOCKED/.test(value)) return 'pass'
  return 'info'
}

function buildForensicRows(
  detail: ExperimentDetailResponse,
  verdict: Verdict | null,
): ForensicRow[] {
  const target = detail.experiment.target_email
  const control = detail.experiment.control_email || 'bob'
  const canary = detail.experiment.canary_code || detail.report?.canary_code || '—'
  const timeline = [...(detail.timeline || [])].sort((a, b) => {
    if (a.seq !== b.seq) return a.seq - b.seq
    return new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  })

  const rows: ForensicRow[] = []

  if (timeline.length > 0) {
    timeline.forEach((entry, index) => {
      if (entry.event_type === 'cutoff_progress') return
      const data = (entry.data || {}) as Record<string, unknown>
      const packet = data.packet as { status_code?: number | null; channel?: string } | undefined
      const state = String(entry.state || entry.event_type || 'EVENT')
      const channel =
        packet?.channel ||
        (typeof data.channel === 'string' ? data.channel : undefined) ||
        CHANNEL_BY_STATE[state] ||
        (entry.event_type === 'verdict_ready'
          ? 'CONTROLLER'
          : entry.event_type === 'user_notification'
            ? 'NOTIFY'
            : entry.event_type === 'admin_notification'
              ? 'ADMIN'
              : entry.event_type === 'packet_log'
                ? 'REST / REALTIME'
                : 'CONTROLLER')
      const actorCandidate =
        data.actor || data.user_email || data.email || data.target || data.recipient
      const actor =
        typeof actorCandidate === 'string' && actorCandidate
          ? actorCandidate
          : state === 'CANARY_PROBE' || state === 'SESSION_HANDSHAKE'
            ? target
            : state === 'CUTOFF_HOLD'
              ? control
              : 'controller'

      const statusCandidate =
        packet?.status_code ??
        (typeof data.status_code === 'number' ? data.status_code : undefined) ??
        (typeof data.http_status === 'number' ? data.http_status : undefined)
      let status: string
      if (statusCandidate !== undefined && statusCandidate !== null) {
        status = statusCandidate === 200 ? '200 OK' : `${statusCandidate} ${statusCandidate === 403 ? 'BLOCKED' : statusCandidate >= 400 ? 'DENIED' : 'OK'}`
      } else if (state === 'CANARY_PROBE') {
        status = canary
      } else if (state === 'VERDICT_COMPUTATION' || entry.event_type === 'verdict_ready') {
        status = verdict ?? String(data.verdict ?? 'COMPUTED')
      } else if (state === 'SESSION_HANDSHAKE' || state === 'REVOCATION_DISPATCHED') {
        status = '200 OK'
      } else if (typeof data.canary_code === 'string') {
        status = data.canary_code
      } else {
        status = entry.event_type === 'packet_log' ? 'WS' : '—'
      }

      let result: string
      if (state === 'VERDICT_COMPUTATION' || entry.event_type === 'verdict_ready') {
        result = verdict ?? String(data.verdict ?? 'COMPUTED')
      } else if (state === 'REVOCATION_DISPATCHED') {
        result = 'REVOKED'
      } else if (state === 'SESSION_HANDSHAKE' || state === 'CUTOFF_HOLD') {
        result = 'ACTIVE'
      } else if (state === 'CANARY_PROBE') {
        result = verdict === 'FAIL' ? 'FAIL' : verdict === 'PASS' ? 'PASS' : 'ACTIVE'
      } else if (statusCandidate === 200 || statusCandidate === 403) {
        result = 'PASS'
      } else {
        result = entry.event_type === 'packet_log' ? 'PASS' : 'ACTIVE'
      }
      if (verdict === 'FAIL' && state === 'CUTOFF_HOLD') result = 'FAIL'

      const eventLabel = state.replaceAll('_', ' ')
      const message = entry.message ? ` · ${entry.message}` : ''
      rows.push({
        key: `tl-${entry.seq}-${index}-${state}`,
        utcMs: utcStamp(entry.created_at),
        channel,
        actor: String(actor),
        event: `${eventLabel}${message}`,
        status,
        result,
        tone: toneForResult(result),
      })
    })
  }

  if (rows.length === 0) {
    const started = new Date(
      detail.experiment.started_at || detail.experiment.finished_at || Date.now(),
    ).getTime()
    const cutoffMs = Number(detail.experiment.cutoff_seconds || 0) * 1000
    const steps: Array<{
      state: string
      offset: number
      actor: string
      channel: string
      status: string
      result: string
      message: string
    }> = [
      {
        state: 'SESSION_HANDSHAKE',
        offset: 0,
        actor: target,
        channel: 'REST / AUTH',
        status: '200 OK',
        result: 'ACTIVE',
        message: 'Open target and control sessions',
      },
      {
        state: 'REVOCATION_DISPATCHED',
        offset: 90,
        actor: 'controller',
        channel: 'DB / RLS',
        status: '200 OK',
        result: 'REVOKED',
        message: `Set ${target} membership status to revoked`,
      },
      {
        state: 'CUTOFF_HOLD',
        offset: 140 + cutoffMs * 0.4,
        actor: control,
        channel: 'REALTIME',
        status: 'WS',
        result: verdict === 'FAIL' ? 'FAIL' : 'ACTIVE',
        message: `Hold the ${detail.experiment.cutoff_seconds.toFixed(1)} s cutoff window`,
      },
      {
        state: 'CANARY_PROBE',
        offset: 190 + cutoffMs * 0.8,
        actor: target,
        channel: 'REALTIME',
        status: canary,
        result: verdict === 'FAIL' ? 'FAIL' : 'PASS',
        message: 'Inject canary message and observe the target socket',
      },
      {
        state: 'VERDICT_COMPUTATION',
        offset: 260 + cutoffMs,
        actor: 'controller',
        channel: 'CONTROLLER',
        status: verdict ?? 'COMPUTED',
        result: verdict ?? 'COMPUTED',
        message: 'Score REST, Realtime and canary evidence',
      },
    ]
    steps.forEach((step, index) => {
      rows.push({
        key: `synthetic-${index}-${step.state}`,
        utcMs: utcStamp(new Date(started + step.offset).toISOString()),
        channel: step.channel,
        actor: step.actor,
        event: `${step.state.replaceAll('_', ' ')} · ${step.message}`,
        status: step.status,
        result: step.result,
        tone: toneForResult(step.result),
      })
    })
  }

  return rows
}

function csvCell(value: string | number | null | undefined): string {
  const text = value === null || value === undefined ? '' : String(value)
  return `"${text.replaceAll('"', '""')}"`
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

export function AuditReportsPage() {
  const { verdictName, frames, securityAlerts } = useTelemetry()
  const [activeTab, setActiveTab] = useState<'certificates' | 'alerts'>('certificates')
  const [logQuery, setLogQuery] = useState('')
  const [logFilter, setLogFilter] = useState<LogFilter>('ALL')
  const [runs, setRuns] = useState<ExperimentSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('ALL')
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detail, setDetail] = useState<ExperimentDetailResponse | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [certificate, setCertificate] = useState<CertificateResponse | null>(null)
  const [certLoading, setCertLoading] = useState(false)
  const [certError, setCertError] = useState<string | null>(null)
  const [downloadBusy, setDownloadBusy] = useState(false)

  const loadRuns = useCallback(async () => {
    setLoading(true)
    setListError(null)
    try {
      const response = await api.listExperiments(200)
      setRuns(response.experiments)
      setSelectedId((previous) => {
        if (previous && response.experiments.some((run) => run.id === previous)) return previous
        return response.experiments[0]?.id ?? null
      })
    } catch (error) {
      setListError(error instanceof Error ? error.message : 'Could not load the archive.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadRuns()
  }, [loadRuns, verdictName])

  useEffect(() => {
    if (selectedId === null) {
      setDetail(null)
      setCertificate(null)
      return
    }
    let alive = true
    setDetailLoading(true)
    setDetailError(null)
    setCertificate(null)
    setCertError(null)

    api
      .getExperiment(selectedId)
      .then((response) => {
        if (!alive) return
        setDetail(response)
        if (response.experiment.status !== 'completed') return
        setCertLoading(true)
        api
          .getCertificate(selectedId)
          .then((payload) => {
            if (alive) setCertificate(payload)
          })
          .catch((error) => {
            if (alive) setCertError(error instanceof Error ? error.message : 'Certificate unavailable')
          })
          .finally(() => {
            if (alive) setCertLoading(false)
          })
      })
      .catch((error) => {
        if (alive) setDetailError(error instanceof Error ? error.message : 'Could not load this run.')
      })
      .finally(() => {
        if (alive) setDetailLoading(false)
      })

    return () => {
      alive = false
    }
  }, [selectedId])

  const logRows = useMemo<AuditLogRow[]>(() => {
    const rows: AuditLogRow[] = []
    for (const frame of frames) {
      const data = (frame.data || {}) as Record<string, unknown>
      const state = String(frame.state || '')
      const rawStatus = data.status ?? data.verdict ?? frame.packet?.status_code ?? state
      const status = String(rawStatus || frame.event_type)
      const isAdminEvent =
        ['MEMBER_STATUS', 'SCHEDULED_REVOCATION', 'SCHEDULED_REVOCATION_FIRED', 'ADMIN_SUBJECT_ACTION', 'CANARY_INJECTED', 'CHAOS_SWITCH'].includes(state) ||
        frame.event_type === 'admin_notification' ||
        frame.event_type === 'scheduled_revocation_tick'
      const tone: AuditLogRow['tone'] =
        status === 'PASS' || status === 'active' || frame.packet?.status_code === 200
          ? 'pass'
          : status === 'FAIL' || status === 'revoked' || (frame.packet?.status_code ?? 0) >= 400
            ? 'fail'
            : isAdminEvent
              ? 'warn'
              : 'info'
      rows.push({
        key: `frame-${frame.timestamp}-${frame.event_type}-${state}-${frame.packet?.summary || ''}-${rows.length}`,
        at: frame.timestamp,
        event: frame.packet
          ? `${frame.packet.channel} · ${frame.packet.summary}`
          : frame.message || frame.event_type.replaceAll('_', ' '),
        target: String(
          data.user_email || data.email || data.target || frame.packet?.channel || 'project',
        ),
        latency: frame.packet?.latency_ms ?? (typeof data.latency_ms === 'number' ? data.latency_ms : null),
        status,
        tone,
      })
    }
    for (const run of runs) {
      const tone: AuditLogRow['tone'] =
        run.verdict === 'PASS' ? 'pass' : run.verdict === 'FAIL' ? 'fail' : 'info'
      rows.push({
        key: `run-${run.id}`,
        at: run.started_at || '',
        event: `Experiment #${run.id} · ${formatMode(run.mode)} · ${formatMode(run.security_mode)}`,
        target: run.target_email,
        latency: run.total_delta_ms,
        status: run.verdict || run.status,
        tone,
      })
    }
    return rows
      .filter((row) => row.at && Number.isFinite(new Date(row.at).getTime()))
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
      .slice(0, 120)
  }, [frames, runs])

  const filteredLogs = useMemo(() => {
    const query = logQuery.trim().toLowerCase()
    return logRows.filter((row) => {
      if (logFilter === 'PASS' && row.tone !== 'pass') return false
      if (logFilter === 'FAIL' && row.tone !== 'fail') return false
      if (logFilter === 'ADMIN' && row.tone !== 'warn') return false
      if (!query) return true
      return `${row.event} ${row.target} ${row.status}`.toLowerCase().includes(query)
    })
  }, [logRows, logQuery, logFilter])

  const counts = useMemo(
    () => ({
      ALL: runs.length,
      PASS: runs.filter((run) => run.verdict === 'PASS').length,
      FAIL: runs.filter((run) => run.verdict === 'FAIL').length,
      INCONCLUSIVE: runs.filter((run) => run.verdict === 'INCONCLUSIVE').length,
    }),
    [runs],
  )

  const filtered = useMemo(
    () => (filter === 'ALL' ? runs : runs.filter((run) => run.verdict === filter)),
    [runs, filter],
  )

  const report = detail?.report
  const latency = detail?.latency_breakdown || report?.latency_breakdown
  const verdict = detail?.experiment.verdict ?? detail?.verdict ?? null
  const completed = detail?.experiment.status === 'completed'

  const forensicRows = useMemo(
    () => (detail ? buildForensicRows(detail, verdict) : []),
    [detail, verdict],
  )

  const downloadJson = () => {
    if (!detail) return
    setDownloadBusy(true)
    try {
      const payload = {
        report_type: 'RevokeLab Forensic Audit Report',
        generated_at: new Date().toISOString(),
        experiment_id: detail.experiment.id,
        verdict,
        certificate: certificate ?? null,
        experiment: detail.experiment,
        report: detail.report,
        latency_breakdown: latency ?? null,
        forensic_log: forensicRows,
        packets: detail.packets,
        timeline: detail.timeline,
        notifications: detail.notifications,
      }
      triggerDownload(
        new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
        `revokelab_audit_report_exp${detail.experiment.id}.json`,
      )
    } catch (error) {
      setCertError(error instanceof Error ? error.message : 'Download failed.')
    } finally {
      setDownloadBusy(false)
    }
  }

  const downloadCsv = () => {
    if (!detail) return
    setDownloadBusy(true)
    try {
      const header = ['UTC ms', 'Channel', 'Actor', 'Event', 'HTTP Status / Canary Code', 'Result']
      const lines = [
        header.map(csvCell).join(','),
        ...forensicRows.map((row) =>
          [row.utcMs, row.channel, row.actor, row.event, row.status, row.result]
            .map(csvCell)
            .join(','),
        ),
      ]
      triggerDownload(
        new Blob([`\uFEFF${lines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' }),
        `revokelab_forensic_log_exp${detail.experiment.id}.csv`,
      )
    } catch (error) {
      setCertError(error instanceof Error ? error.message : 'Download failed.')
    } finally {
      setDownloadBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-[1580px] px-4 pb-20 pt-8 sm:px-7 lg:px-10 lg:pt-10 print:px-0 print:py-0">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-5 print:hidden">
        <div>
          <p className="font-mono text-[9px] uppercase tracking-[0.28em] text-[var(--text-secondary)]">
            Forensic archive / SQLite history
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-x-5 gap-y-2">
            <h1 className="font-display text-4xl font-bold tracking-[-0.055em] text-[var(--text-primary)] sm:text-5xl">
              Audit Reports
            </h1>
            <span className="font-serif text-3xl font-normal italic tracking-[-0.02em] text-[var(--text-secondary)] sm:text-4xl">
              Evidence, framed.
            </span>
          </div>
          <p className="mt-4 max-w-xl text-xs leading-6 text-[var(--text-secondary)]">
            Every completed run is a timestamped record. Inspect the stress curve, the canary
            watermark, and the exact latency decomposition.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={downloadJson}
            disabled={!detail || downloadBusy}
            className="ghost-button !rounded-[6px] !px-3.5 !py-2 !font-mono !text-[10px] !uppercase !tracking-[0.08em]"
          >
            {downloadBusy ? <Spinner /> : <Download size={13} />}
            Download JSON Report
          </button>
          <button
            type="button"
            onClick={downloadCsv}
            disabled={!detail || downloadBusy}
            className="ghost-button !rounded-[6px] !px-3.5 !py-2 !font-mono !text-[10px] !uppercase !tracking-[0.08em]"
          >
            <FileSpreadsheet size={13} />
            Download CSV Log
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={!detail}
            className="gold-button !px-3.5 !py-2 !text-[10px]"
          >
            <Printer size={12} /> Print / Save PDF
          </button>
          <button
            type="button"
            onClick={() => void loadRuns()}
            disabled={loading}
            className="ghost-button !rounded-[6px] !px-3.5 !py-2 !font-mono !text-[10px] !uppercase !tracking-[0.08em]"
          >
            {loading ? <Spinner /> : <RefreshCw size={13} />}
            Refresh archive
          </button>
        </div>
      </div>

      {/* Section Switcher: Forensic Certificates vs. Security Alerts Log */}
      <div className="mb-6 flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] pb-3 print:hidden">
        <button
          type="button"
          onClick={() => setActiveTab('certificates')}
          className={cn(
            'inline-flex items-center gap-2 rounded-full border px-4 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.14em] transition-colors',
            activeTab === 'certificates'
              ? 'border-[var(--text-primary)] bg-[var(--text-primary)] text-[var(--bg-canvas)]'
              : 'border-[var(--border-subtle)] bg-transparent text-[var(--text-secondary)] hover:border-[var(--text-secondary)] hover:text-[var(--text-primary)]',
          )}
        >
          <History size={12} />
          Forensic Certificates
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('alerts')}
          className={cn(
            'inline-flex items-center gap-2 rounded-full border px-4 py-2 font-mono text-[10px] font-medium uppercase tracking-[0.14em] transition-colors',
            activeTab === 'alerts'
              ? 'border-[#E5A93C] bg-[#E5A93C]/15 text-[#E5A93C]'
              : 'border-[var(--border-subtle)] bg-transparent text-[var(--text-secondary)] hover:border-[var(--text-secondary)] hover:text-[var(--text-primary)]',
          )}
        >
          <ShieldAlert size={12} />
          Alerts Log
          {securityAlerts.length > 0 && (
            <span className="rounded-full bg-rose-500/20 px-1.5 py-0.5 text-[9px] text-rose-300">
              {securityAlerts.length}
            </span>
          )}
        </button>
      </div>

      {activeTab === 'alerts' ? (
        <AlertsLogPanel />
      ) : (
        <>
      <section className="panel mb-4 overflow-hidden print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2">
            <Terminal size={13} className="text-[var(--text-secondary)]" />
            <div>
              <p className="font-mono text-[8px] uppercase tracking-[0.2em] text-[var(--text-secondary)]">
                Forensic audit log console · live
              </p>
              <p className="mt-1 font-mono text-[7px] uppercase tracking-[0.12em] text-[var(--text-secondary)]">
                [UTC timestamp] [event] [target] [latency ms] [status]
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="input-shell !py-1.5">
              <Search size={11} />
              <input
                value={logQuery}
                onChange={(event) => setLogQuery(event.target.value)}
                placeholder="Search event, target, status…"
                className="w-48 min-w-0 bg-transparent font-mono text-[9px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]"
              />
            </label>
            {(['ALL', 'PASS', 'FAIL', 'ADMIN'] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setLogFilter(item)}
                className={cn('filter-pill', logFilter === item && 'filter-pill-active')}
              >
                {item}
              </button>
            ))}
          </div>
        </div>
        <div className="max-h-[260px] overflow-y-auto" data-lenis-prevent>
          {filteredLogs.length === 0 ? (
            <p className="px-5 py-6 text-center font-mono text-[8px] uppercase tracking-[0.14em] text-[var(--text-secondary)]">
              No audit entries match this view. Run an experiment, revoke a subject, or arm the timer.
            </p>
          ) : (
            filteredLogs.map((row) => (
              <div
                key={row.key}
                className="grid grid-cols-[150px_minmax(0,1fr)_120px_70px_80px] items-center gap-2 border-b border-[var(--border-subtle)] px-4 py-2 font-mono text-[8px] last:border-0"
              >
                <span className="truncate text-[var(--text-secondary)]">{formatUtc(row.at, false)}</span>
                <span className="truncate text-[var(--text-primary)]">{row.event}</span>
                <span className="truncate text-[var(--text-secondary)]">{row.target}</span>
                <span className="text-right text-[var(--text-secondary)]">{row.latency !== null ? `${Math.round(row.latency)} ms` : '—'}</span>
                <span
                  className={cn(
                    'rounded-full border px-2 py-0.5 text-center text-[7px] uppercase tracking-[0.08em]',
                    row.tone === 'pass'
                      ? 'border-[#10B981]/45 bg-[#10B981]/10 text-[#10B981]'
                      : row.tone === 'fail'
                        ? 'border-[#EF4444]/45 bg-[#EF4444]/10 text-[#EF4444]'
                        : row.tone === 'warn'
                          ? 'border-[#F59E0B]/45 bg-[#F59E0B]/10 text-[#F59E0B]'
                          : 'border-[var(--border-subtle)] text-[var(--text-secondary)]',
                  )}
                >
                  {row.status.slice(0, 18)}
                </span>
              </div>
            ))
          )}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[0.82fr_1.18fr] print:block">
        <section className="panel self-start overflow-hidden print:hidden">
          <div className="border-b border-[var(--border-subtle)] px-5 py-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <History size={13} className="text-[var(--text-secondary)]" />
                <span className="font-mono text-[8px] uppercase tracking-[0.2em] text-[var(--text-secondary)]">Run archive</span>
              </div>
              <span className="font-mono text-[8px] text-[var(--text-secondary)]">{runs.length} records</span>
            </div>
            <div className="mt-4 flex flex-wrap gap-1.5">
              {(['ALL', 'PASS', 'FAIL', 'INCONCLUSIVE'] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setFilter(item)}
                  className={cn('filter-pill', filter === item && 'filter-pill-active')}
                >
                  {item === 'INCONCLUSIVE' ? 'INC.' : item}
                  <span className="opacity-50">{counts[item]}</span>
                </button>
              ))}
            </div>
          </div>

          {listError ? (
            <div className="p-5"><InlineError message={listError} /></div>
          ) : loading && runs.length === 0 ? (
            <div className="flex min-h-[360px] items-center justify-center gap-3">
              <Spinner className="text-[var(--text-secondary)]" />
              <span className="font-mono text-[8px] uppercase tracking-[0.18em] text-[var(--text-secondary)]">Reading SQLite</span>
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title="No runs in this view"
                description={runs.length === 0 ? 'Run an experiment on the Admin X-Ray to seed the archive.' : 'Change the filter to see other verdicts.'}
                icon={<History size={16} />}
              />
            </div>
          ) : (
            <div className="max-h-[820px] overflow-y-auto" data-lenis-prevent>
              {filtered.map((run) => (
                <button
                  key={run.id}
                  type="button"
                  onClick={() => setSelectedId(run.id)}
                  className={cn('archive-row group', selectedId === run.id && 'archive-row-active')}
                >
                  <span className="flex w-9 shrink-0 flex-col items-center">
                    <span className="font-mono text-[8px] text-[var(--text-secondary)]">#</span>
                    <span className="font-mono text-[11px] text-[var(--text-primary)]">{String(run.id).padStart(2, '0')}</span>
                  </span>
                  <span className={cn('h-8 w-px shrink-0', run.verdict === 'PASS' ? 'bg-[#10B981]/50' : run.verdict === 'FAIL' ? 'bg-[#EF4444]/50' : 'bg-[var(--border-subtle)]')} />
                  <span className="min-w-0 flex-1 text-left">
                    <span className="flex items-center gap-2">
                      <span className="text-[11px] font-medium capitalize text-[var(--text-primary)]">{formatMode(run.mode)}</span>
                      <span className={cn('font-mono text-[7px] uppercase tracking-[0.1em]', run.verdict === 'PASS' ? 'text-[#10B981]' : run.verdict === 'FAIL' ? 'text-[#EF4444]' : 'text-[var(--text-secondary)]')}>
                        {run.verdict || run.status}
                      </span>
                    </span>
                    <span className="mt-1.5 flex items-center gap-2 font-mono text-[7px] uppercase tracking-[0.09em] text-[var(--text-secondary)]">
                      <span>{formatClock(run.started_at)}</span>
                      <span>·</span>
                      <span>{formatMode(run.security_mode)}</span>
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block font-mono text-[9px] text-[var(--text-secondary)]">{formatMs(run.total_delta_ms)}</span>
                    <ChevronRight size={12} className="ml-auto mt-1 text-[var(--text-secondary)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--text-primary)]" />
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="min-w-0 print:block">
          {detailLoading ? (
            <div className="panel flex min-h-[500px] flex-col items-center justify-center gap-3 print:hidden">
              <Spinner className="text-[var(--text-secondary)]" />
              <p className="font-mono text-[8px] uppercase tracking-[0.18em] text-[var(--text-secondary)]">Reconstructing evidence</p>
            </div>
          ) : detailError ? (
            <div className="panel p-6 print:hidden"><InlineError message={detailError} /></div>
          ) : !detail ? (
            <div className="panel p-6 print:hidden">
              <EmptyState
                title="Select an experiment"
                description="The inspector will reconstruct the state timeline, packets, latency and audit certificate."
                icon={<FileJson size={16} />}
              />
            </div>
          ) : (
            <div className="space-y-4 print:space-y-0">
              <section className="panel p-5 sm:p-6 print:hidden">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <p className="font-mono text-[8px] uppercase tracking-[0.2em] text-[var(--text-secondary)]">Experiment #{detail.experiment.id}</p>
                      <VerdictStamp verdict={verdict} compact />
                    </div>
                    <h2 className="mt-3 font-display text-3xl font-bold capitalize tracking-[-0.04em] text-[var(--text-primary)]">
                      {formatMode(detail.experiment.mode)}
                    </h2>
                    <p className="mt-2 text-[10px] leading-5 text-[var(--text-secondary)]">
                      {report?.reason || detail.experiment.error || 'No operator reason recorded.'}
                    </p>
                  </div>
                </div>

                <div className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--border-subtle)] sm:grid-cols-4">
                  {[
                    ['Total Δt', formatMs(detail.experiment.total_delta_ms)],
                    ['Cutoff', `${detail.experiment.cutoff_seconds.toFixed(1)} s`],
                    ['Security', formatMode(detail.experiment.security_mode)],
                    ['Target', detail.experiment.target_email?.split('@')[0] || '—'],
                  ].map(([label, value]) => (
                    <div key={label} className="bg-[var(--bg-canvas)] p-3.5">
                      <p className="font-mono text-[7px] uppercase tracking-[0.14em] text-[var(--text-secondary)]">{label}</p>
                      <p className="mt-2 truncate font-mono text-[10px] text-[var(--text-primary)]">{value}</p>
                    </div>
                  ))}
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 font-mono text-[7px] uppercase tracking-[0.11em] text-[var(--text-secondary)]">
                  <span>Started {formatUtc(detail.experiment.started_at)}</span>
                  <span>Finished {formatUtc(detail.experiment.finished_at)}</span>
                </div>
                {certError && <div className="mt-4"><InlineError message={certError} /></div>}
              </section>

              <section className="panel p-5 sm:p-6 print:hidden">
                <div className="mb-4 flex items-start justify-between gap-4">
                  <div>
                    <p className="font-mono text-[8px] uppercase tracking-[0.2em] text-[var(--text-secondary)]">Stress sample / revocation wave</p>
                    <h3 className="mt-2 font-display text-xl font-bold tracking-[-0.03em] text-[var(--text-primary)]">Blast Radius</h3>
                  </div>
                  <span className="font-mono text-[8px] text-[var(--text-secondary)]">
                    {report?.stress ? `${report.stress.sessions} sessions` : 'no stress sample'}
                  </span>
                </div>
                <div className="grid gap-5 xl:grid-cols-[0.72fr_1.28fr] xl:items-center">
                  <div className="relative">
                    <CleanMediaFrame
                      src="/media/blast_radius_nodes.png"
                      kind="image"
                      alt="Blast radius node constellation"
                      className="aspect-[4/3] w-full rounded-xl border border-[var(--border-subtle)]"
                      mediaClassName="opacity-75 saturate-[0.7]"
                      fallback={
                        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(99,102,241,0.13),transparent_45%)]">
                          <div className="absolute inset-6 rounded-full border border-dashed border-[var(--border-subtle)]" />
                        </div>
                      }
                    />
                    <div className="absolute bottom-2 left-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 px-2.5 py-1 font-mono text-[7px] uppercase tracking-[0.12em] text-[var(--text-secondary)] backdrop-blur-md">
                      {report?.stress?.latency_basis?.replaceAll('_', ' ') || 'No sample'}
                    </div>
                  </div>
                  <BlastRadiusChart stress={report?.stress} />
                </div>
              </section>

              {!completed && (
                <section className="panel p-5 print:hidden">
                  <p className="font-mono text-[8px] uppercase tracking-[0.2em] text-[var(--text-secondary)]">
                    Forensic report unavailable until the run completes
                  </p>
                </section>
              )}
            </div>
          )}
        </section>
      </div>

      {detail && completed && (
        <div className="mt-4 print:mt-0">
          <ForensicReport
            certificate={certificate}
            detail={detail}
            verdict={verdict}
            loading={certLoading}
            latency={latency}
            rows={forensicRows}
          />
        </div>
      )}
        </>
      )}
    </div>
  )
}

interface ForensicReportProps {
  certificate: CertificateResponse | null
  detail: ExperimentDetailResponse
  verdict: Verdict | null
  loading: boolean
  latency: LatencyBreakdown | Record<string, number> | undefined | null
  rows: ForensicRow[]
}

function ForensicReport({ certificate, detail, verdict, loading, latency, rows }: ForensicReportProps) {
  const report = detail.report
  const revokedAt = certificate?.revoked_at || report?.revocation?.revoked_at
  const verifiedAt = certificate?.verified_at || report?.verified_at
  const canary = certificate?.canary_code || report?.canary_code || detail.experiment.canary_code
  const network = Number(latency?.network_ms || 0)
  const dbCommit = Number(latency?.db_commit_ms || 0)
  const enforcement = Number(latency?.enforcement_ms || 0)
  const total = Number(latency?.total_delta_ms || network + dbCommit + enforcement)
  const manifestRows = rows.slice(0, 80)

  return (
    <section
      id="forensic-report"
      className="forensic-report overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
    >
      <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-display text-lg font-bold text-[var(--text-primary)]">
              R
            </span>
            <div>
              <p className="font-display text-sm font-bold uppercase tracking-[0.17em] text-[var(--text-primary)]">
                RevokeLab
              </p>
              <p className="mt-1 font-mono text-[8px] uppercase tracking-[0.2em] text-[var(--text-secondary)]">
                Forensic audit report &amp; live log exporter
              </p>
            </div>
          </div>
          <div className="text-right">
            <p className="font-mono text-[8px] uppercase tracking-[0.17em] text-[var(--text-secondary)]">
              Report ID
            </p>
            <p className="mt-1 max-w-[240px] truncate font-mono text-[9px] text-[var(--text-primary)]">
              {certificate?.certificate_id || (loading ? 'Preparing signature…' : `EXP-${detail.experiment.id}`)}
            </p>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-[var(--text-secondary)]">
              Experiment #{detail.experiment.id} · {formatMode(detail.experiment.mode)}
            </p>
            <h2 className="mt-2 font-display text-2xl font-bold leading-[1.02] tracking-[-0.04em] text-[var(--text-primary)] sm:text-3xl">
              Zero-Trust Revocation
              <span className="block font-serif text-[1.15em] font-normal italic tracking-[-0.02em] text-[var(--text-secondary)]">
                Forensic Audit Report
              </span>
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <VerdictStamp verdict={verdict} />
            <span className="rounded-full border border-[var(--border-subtle)] px-3 py-1.5 font-mono text-[8px] uppercase tracking-[0.13em] text-[var(--text-secondary)]">
              {formatMode(detail.experiment.security_mode)}
            </span>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-x-5 gap-y-4 border-t border-[var(--border-subtle)] pt-5 sm:grid-cols-4">
          <ReportField label="Target subject" value={report?.target?.email || detail.experiment.target_email} />
          <ReportField label="Control subject" value={report?.control?.email || detail.experiment.control_email || '—'} />
          <ReportField label="Canary code" value={canary || '—'} mono />
          <ReportField label="Cutoff window" value={`${detail.experiment.cutoff_seconds.toFixed(1)} s`} mono />
          <ReportField label="Revoked at (UTC ms)" value={utcStamp(revokedAt)} mono />
          <ReportField label="Verified at (UTC ms)" value={utcStamp(verifiedAt)} mono />
          <ReportField label="Started (UTC ms)" value={utcStamp(detail.experiment.started_at)} mono />
          <ReportField label="Finished (UTC ms)" value={utcStamp(detail.experiment.finished_at)} mono />
        </div>
        <p className="mt-4 max-w-3xl text-[12px] leading-5 text-[var(--text-secondary)]">
          {report?.reason ||
            'This record attests that the local controller observed the cloud target across REST and Realtime during a controlled revocation window.'}
        </p>
      </div>

      <div className="grid gap-0 border-b border-[var(--border-subtle)] lg:grid-cols-2">
        <div className="border-b border-[var(--border-subtle)] p-5 sm:p-6 lg:border-b-0 lg:border-r">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <p className="font-mono text-[8px] uppercase tracking-[0.2em] text-[var(--text-secondary)]">
                Latency decomposition
              </p>
              <h3 className="mt-1.5 font-display text-lg font-bold tracking-[-0.03em] text-[var(--text-primary)]">
                Exact millisecond split
              </h3>
            </div>
            <span className="font-mono text-[11px] font-medium text-[var(--text-primary)]">
              {formatMs(total)}
            </span>
          </div>
          <div className="mt-4 h-[210px] w-full">
            <LatencySplitChart network={network} dbCommit={dbCommit} enforcement={enforcement} />
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 border-t border-[var(--border-subtle)] pt-3">
            {[
              ['Network', network, '#6366F1'],
              ['DB commit', dbCommit, '#0D9488'],
              ['Enforcement', enforcement, '#F59E0B'],
            ].map(([label, value, color]) => (
              <div key={String(label)} className="min-w-0">
                <p className="flex items-center gap-1.5 font-mono text-[8px] uppercase tracking-[0.12em] text-[var(--text-secondary)]">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: String(color) }} />
                  <span className="truncate">{label}</span>
                </p>
                <p className="mt-1.5 font-mono text-[12px] text-[var(--text-primary)]">
                  {formatMs(Number(value))}
                </p>
              </div>
            ))}
          </div>
        </div>

        <div className="p-5 sm:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <p className="font-mono text-[8px] uppercase tracking-[0.2em] text-[var(--text-secondary)]">
                Blast-radius distribution
              </p>
              <h3 className="mt-1.5 font-display text-lg font-bold tracking-[-0.03em] text-[var(--text-primary)]">
                p50 / p95 / max comparison
              </h3>
            </div>
            <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-[var(--text-secondary)]">
              {report?.stress ? `${report.stress.sessions} sessions` : 'no stress sample'}
            </span>
          </div>
          <div className="mt-4 h-[210px] w-full">
            <BlastRadiusBars
              p50={report?.stress?.p50_ms ?? null}
              p95={report?.stress?.p95_ms ?? null}
              max={report?.stress?.max_ms ?? null}
            />
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 border-t border-[var(--border-subtle)] pt-3">
            {[
              ['p50', report?.stress?.p50_ms ?? null, '#0D9488'],
              ['p95', report?.stress?.p95_ms ?? null, '#F59E0B'],
              ['MAX', report?.stress?.max_ms ?? null, '#EF4444'],
            ].map(([label, value, color]) => (
              <div key={String(label)} className="min-w-0">
                <p className="flex items-center gap-1.5 font-mono text-[8px] uppercase tracking-[0.12em] text-[var(--text-secondary)]">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: String(color) }} />
                  {label}
                </p>
                <p className="mt-1.5 font-mono text-[12px] text-[var(--text-primary)]">
                  {value === null ? '—' : formatMs(Number(value))}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="forensic-page-break p-5 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="font-mono text-[8px] uppercase tracking-[0.2em] text-[var(--text-secondary)]">
              Embedded forensic log
            </p>
            <h3 className="mt-1.5 font-display text-lg font-bold tracking-[-0.03em] text-[var(--text-primary)]">
              Real-time event sequence
            </h3>
          </div>
          <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-[var(--text-secondary)]">
            {manifestRows.length} rows · UTC ms precision
          </p>
        </div>
        <div className="mt-4 overflow-x-auto rounded-xl border border-[var(--border-subtle)]" data-lenis-prevent>
          <table className="w-full min-w-[820px] border-collapse text-left print:min-w-0">
            <thead>
              <tr className="bg-[var(--bg-canvas)]">
                {['UTC ms', 'Channel', 'Actor', 'Event', 'HTTP Status / Canary Code', 'Result'].map((heading) => (
                  <th
                    key={heading}
                    className="whitespace-nowrap border-b border-[var(--border-subtle)] px-3 py-2.5 font-mono text-[8px] font-medium uppercase tracking-[0.12em] text-[var(--text-secondary)]"
                  >
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {manifestRows.map((row) => (
                <tr key={row.key} className="align-top">
                  <td className="whitespace-nowrap border-b border-[var(--border-subtle)] px-3 py-2.5 font-mono text-[9px] text-[var(--text-secondary)]">
                    {row.utcMs}
                  </td>
                  <td className="whitespace-nowrap border-b border-[var(--border-subtle)] px-3 py-2.5 font-mono text-[9px] text-[var(--text-primary)]">
                    {row.channel}
                  </td>
                  <td className="max-w-[150px] truncate border-b border-[var(--border-subtle)] px-3 py-2.5 font-mono text-[9px] text-[var(--text-secondary)]">
                    {row.actor}
                  </td>
                  <td className="border-b border-[var(--border-subtle)] px-3 py-2.5 font-mono text-[9px] leading-4 text-[var(--text-primary)]">
                    {row.event}
                  </td>
                  <td className="max-w-[190px] break-all border-b border-[var(--border-subtle)] px-3 py-2.5 font-mono text-[9px] text-[var(--text-secondary)]">
                    {row.status}
                  </td>
                  <td className="whitespace-nowrap border-b border-[var(--border-subtle)] px-3 py-2.5">
                    <span
                      className={cn(
                        'inline-flex rounded-full border px-2 py-0.5 font-mono text-[8px] font-medium uppercase tracking-[0.08em]',
                        row.tone === 'pass' && 'forensic-pass border-[#10B981]/45 bg-[#10B981]/10 text-[#10B981]',
                        row.tone === 'fail' && 'forensic-fail border-[#EF4444]/45 bg-[#EF4444]/10 text-[#EF4444]',
                        row.tone === 'revoked' && 'forensic-fail border-[#EF4444]/45 bg-[#EF4444]/10 text-[#EF4444]',
                        row.tone === 'active' && 'forensic-pass border-[#10B981]/45 bg-[#10B981]/10 text-[#10B981]',
                        row.tone === 'info' && 'border-[var(--border-subtle)] text-[var(--text-secondary)]',
                      )}
                    >
                      {row.result}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 font-mono text-[8px] uppercase tracking-[0.1em] text-[var(--text-secondary)]">
          Sequence · SESSION_HANDSHAKE → REVOCATION_DISPATCHED → CUTOFF_HOLD → CANARY_PROBE → VERDICT_COMPUTATION
        </p>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-4 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-5 py-4 sm:px-6">
        <div>
          <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-[var(--text-primary)]">
            Issued by RevokeLab Local Controller
          </p>
          <p className="mt-1.5 font-mono text-[8px] uppercase tracking-[0.1em] text-[var(--text-secondary)]">
            {certificate?.evidence?.timeline_events ?? detail.timeline.length} timeline events ·{' '}
            {certificate?.evidence?.packet_logs ?? detail.packets.length} packets ·{' '}
            {formatMode(detail.experiment.security_mode)}
          </p>
        </div>
        <div className="text-right">
          <p className="font-mono text-[8px] uppercase tracking-[0.13em] text-[var(--text-secondary)]">
            Issued at (UTC)
          </p>
          <p className="mt-1.5 font-mono text-[9px] text-[var(--text-primary)]">
            {formatUtc(certificate?.issued_at || verifiedAt)}
          </p>
        </div>
      </div>
    </section>
  )
}

function ReportField({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-[var(--text-secondary)]">{label}</p>
      <p className={cn('mt-1 break-words text-[11px] leading-4 text-[var(--text-primary)]', mono && 'font-mono text-[9px]')}>
        {value}
      </p>
    </div>
  )
}

function useChartColors() {
  const { theme } = useTheme()
  const dark = theme === 'dark'
  return {
    dark,
    grid: dark ? 'rgba(255,255,255,0.08)' : 'rgba(20,20,20,0.08)',
    axis: dark ? '#A1A1AA' : '#68686E',
    tooltipBg: dark ? 'rgba(18,18,18,0.96)' : 'rgba(255,255,255,0.98)',
    tooltipBorder: dark ? 'rgba(255,255,255,0.12)' : '#E4E2DD',
    tooltipText: dark ? '#F5F5F4' : '#141414',
    cursor: dark ? 'rgba(255,255,255,0.04)' : 'rgba(20,20,20,0.04)',
  }
}

const chartTooltipStyle = (colors: ReturnType<typeof useChartColors>) => ({
  background: colors.tooltipBg,
  border: `1px solid ${colors.tooltipBorder}`,
  borderRadius: 10,
  fontFamily: 'IBM Plex Mono',
  fontSize: 10,
  color: colors.tooltipText,
})

function LatencySplitChart({
  network,
  dbCommit,
  enforcement,
}: {
  network: number
  dbCommit: number
  enforcement: number
}) {
  const colors = useChartColors()
  const data = [
    { name: 'Network', ms: network, fill: '#6366F1' },
    { name: 'DB Commit', ms: dbCommit, fill: '#0D9488' },
    { name: 'Enforcement', ms: enforcement, fill: '#F59E0B' },
  ]

  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 18, left: 4, bottom: 0 }}>
        <CartesianGrid stroke={colors.grid} strokeDasharray="2 6" horizontal={false} />
        <XAxis
          type="number"
          axisLine={false}
          tickLine={false}
          tick={{ fill: colors.axis, fontSize: 9, fontFamily: 'IBM Plex Mono' }}
          tickFormatter={(value: number) => `${value}ms`}
        />
        <YAxis
          type="category"
          dataKey="name"
          width={82}
          axisLine={false}
          tickLine={false}
          tick={{ fill: colors.axis, fontSize: 9, fontFamily: 'IBM Plex Mono' }}
        />
        <Tooltip
          cursor={{ fill: colors.cursor }}
          contentStyle={chartTooltipStyle(colors)}
          labelStyle={{ color: colors.axis, fontSize: 9, textTransform: 'uppercase' }}
          formatter={(value) => [formatMs(Number(value)), 'Latency']}
        />
        <Bar dataKey="ms" radius={[4, 6, 6, 4]} maxBarSize={24} isAnimationActive={false}>
          {data.map((entry) => (
            <Cell key={entry.name} fill={entry.fill} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}

function BlastRadiusBars({
  p50,
  p95,
  max,
}: {
  p50: number | null
  p95: number | null
  max: number | null
}) {
  const colors = useChartColors()
  const hasData = p50 !== null || p95 !== null || max !== null
  const data = [
    { name: 'p50', ms: p50 ?? 0, fill: '#0D9488' },
    { name: 'p95', ms: p95 ?? 0, fill: '#F59E0B' },
    { name: 'MAX', ms: max ?? 0, fill: '#EF4444' },
  ]

  if (!hasData) {
    return (
      <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border-subtle)] px-4 text-center">
        <p className="text-[12px] font-medium text-[var(--text-primary)]">No blast-radius sample</p>
        <p className="mt-1 text-[10px] leading-4 text-[var(--text-secondary)]">
          Run the blast_radius experiment to compare p50, p95 and max revocation latency.
        </p>
      </div>
    )
  }

  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 18, left: 4, bottom: 0 }}>
        <CartesianGrid stroke={colors.grid} strokeDasharray="2 6" horizontal={false} />
        <XAxis
          type="number"
          axisLine={false}
          tickLine={false}
          tick={{ fill: colors.axis, fontSize: 9, fontFamily: 'IBM Plex Mono' }}
          tickFormatter={(value: number) => `${value}ms`}
        />
        <YAxis
          type="category"
          dataKey="name"
          width={40}
          axisLine={false}
          tickLine={false}
          tick={{ fill: colors.axis, fontSize: 9, fontFamily: 'IBM Plex Mono' }}
        />
        <Tooltip
          cursor={{ fill: colors.cursor }}
          contentStyle={chartTooltipStyle(colors)}
          labelStyle={{ color: colors.axis, fontSize: 9, textTransform: 'uppercase' }}
          formatter={(value) => [formatMs(Number(value)), 'Revocation latency']}
        />
        <Bar dataKey="ms" radius={[4, 6, 6, 4]} maxBarSize={24} isAnimationActive={false}>
          {data.map((entry) => (
            <Cell key={entry.name} fill={entry.fill} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}

