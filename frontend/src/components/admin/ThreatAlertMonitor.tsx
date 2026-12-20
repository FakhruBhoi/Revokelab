import { Flame, Globe, LoaderCircle, ShieldAlert, ShieldCheck, Trash2, UserX } from 'lucide-react'
import { useState } from 'react'
import { useTelemetry } from '../../context/TelemetryContext'
import { api } from '../../lib/api'
import { cn, formatUtc } from '../../lib/utils'
import type { SecurityAlertRecord } from '../../types/telemetry'

function alertHeadline(alert: SecurityAlertRecord): string {
  const code = alert.status_code || 403
  const statusWord = code === 401 ? 'Failed' : 'Blocked'
  if (alert.actor_type === 'EMPLOYEE') {
    const name = alert.user_email.startsWith('alice')
      ? 'Alice'
      : alert.user_email.startsWith('bob')
        ? 'Bob'
        : 'Employee'
    return `${name} (${alert.user_email}) · ${alert.location || 'Internal Network'} · ${alert.endpoint} (${code} ${statusWord})`
  }
  return `External IP: ${alert.ip_address || 'Unknown'} · ${alert.location || 'Unknown Origin'} · ${alert.endpoint} (${code} ${statusWord})`
}

export function ThreatAlertMonitor() {
  const { securityAlerts, clearSecurityAlerts, refreshSecurityAlerts } = useTelemetry()
  const [simulating, setSimulating] = useState<'employee' | 'external' | null>(null)
  const [simError, setSimError] = useState<string | null>(null)

  const runSimulation = async (mode: 'employee' | 'external') => {
    setSimulating(mode)
    setSimError(null)
    try {
      await api.simulateAttack({ mode })
      await refreshSecurityAlerts()
    } catch (error) {
      setSimError(error instanceof Error ? error.message : 'Simulation failed.')
    } finally {
      setSimulating(null)
    }
  }

  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.055] px-5 py-4">
        <div>
          <p className="font-mono text-[9px] uppercase tracking-[0.24em] text-[#E5A93C]/70">
            Real-time Threat Telemetry
          </p>
          <h2 className="mt-1.5 font-display text-xl font-bold tracking-[-0.03em] text-white">
            Live Threat &amp; Alert Monitor
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              'inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-[9px] uppercase tracking-[0.14em]',
              securityAlerts.length > 0
                ? 'border-rose-400/40 bg-rose-500/12 text-rose-200'
                : 'border-emerald-400/25 bg-emerald-400/[0.06] text-emerald-300/80',
            )}
          >
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                securityAlerts.length > 0 ? 'animate-pulse bg-rose-400' : 'bg-emerald-400',
              )}
            />
            Active Alerts: {securityAlerts.length}
          </span>

          <button
            type="button"
            onClick={() => void clearSecurityAlerts()}
            disabled={securityAlerts.length === 0}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-white/60 transition-colors hover:border-white/25 hover:text-white disabled:opacity-40"
          >
            <Trash2 size={10} /> Clear / Acknowledge
          </button>
        </div>
      </div>

      {/* One-Click Demo Triggers */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.045] bg-white/[0.015] px-5 py-3">
        <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-white/35">
          One-Click Demo Triggers (5 rapid attempts / 30s)
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void runSimulation('employee')}
            disabled={simulating !== null}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-amber-200 transition-colors hover:bg-amber-500/20 disabled:opacity-50"
          >
            {simulating === 'employee' ? (
              <LoaderCircle size={11} className="animate-spin" />
            ) : (
              <UserX size={11} />
            )}
            Simulate Employee Retry
          </button>

          <button
            type="button"
            onClick={() => void runSimulation('external')}
            disabled={simulating !== null}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/12 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-rose-200 transition-colors hover:bg-rose-500/22 disabled:opacity-50"
          >
            {simulating === 'external' ? (
              <LoaderCircle size={11} className="animate-spin" />
            ) : (
              <Flame size={11} />
            )}
            Simulate External Brute-Force
          </button>
        </div>
      </div>

      {simError && (
        <div className="border-b border-rose-500/25 bg-rose-500/10 px-5 py-2 font-mono text-[10px] text-rose-200">
          {simError}
        </div>
      )}

      {/* Live Alert Feed */}
      <div className="max-h-[340px] space-y-2 overflow-y-auto p-4" data-lenis-prevent>
        {securityAlerts.length === 0 ? (
          <div className="flex min-h-[150px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.08] text-center">
            <ShieldCheck size={18} className="text-emerald-400/45" />
            <p className="text-[11px] text-white/50">No post-revocation or brute-force alerts</p>
            <p className="max-w-[300px] text-[9.5px] leading-4 text-white/28">
              Failed logins, revoked employee 403 retries, or demo simulations appear here in real time.
            </p>
          </div>
        ) : (
          securityAlerts.map((alert, idx) => {
            const eventType = alert.alert_type || alert.event_type || 'POST_REVOKE_ACCESS'
            const isCritical =
              alert.severity === 'CRITICAL' || eventType === 'BRUTE_FORCE_DETECTED'
            const isEmployee = alert.actor_type === 'EMPLOYEE'
            const ts = alert.timestamp || alert.created_at || ''

            return (
              <div
                key={`${alert.id ?? idx}-${ts}-${alert.user_email}-${alert.attempt_count}`}
                className={cn(
                  'rounded-xl border p-3.5 transition-colors',
                  isCritical || !isEmployee
                    ? 'border-rose-500/35 bg-rose-500/[0.05]'
                    : 'border-amber-400/30 bg-amber-400/[0.04]',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[8px] font-semibold uppercase tracking-[0.12em]',
                        isEmployee && !isCritical
                          ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                          : 'border-rose-400/45 bg-rose-500/18 text-rose-200',
                      )}
                    >
                      {isCritical && (
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-400" />
                      )}
                      {isCritical ? 'BRUTE-FORCE DETECTED' : 'POST-REVOKE ATTEMPT'}
                    </span>

                    <span className="inline-flex items-center gap-1 font-mono text-[8px] uppercase tracking-[0.12em] text-white/45">
                      {isEmployee ? <UserX size={10} /> : <Globe size={10} />}
                      {alert.actor_type} · {alert.attempt_count}x / 30s
                    </span>
                  </div>

                  <span className="font-mono text-[8px] text-white/30">
                    {ts ? formatUtc(ts, false) : 'just now'}
                  </span>
                </div>

                <p className="mt-2 font-mono text-[11px] leading-5 text-white/85">
                  {alertHeadline(alert)}
                </p>

                <div className="mt-1.5 flex flex-wrap items-center gap-3 font-mono text-[8px] uppercase tracking-[0.1em] text-white/35">
                  <span className="inline-flex items-center gap-1">
                    <ShieldAlert size={9} /> Severity: {alert.severity}
                  </span>
                  <span>IP: {alert.ip_address || '127.0.0.1'}</span>
                </div>
              </div>
            )
          })
        )}
      </div>
    </section>
  )
}
