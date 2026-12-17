import { motion } from 'framer-motion'
import { Circle, Clock3, ShieldCheck } from 'lucide-react'
import { useMemo } from 'react'
import { useTelemetry } from '../../context/TelemetryContext'
import { cn, formatClock, formatMs } from '../../lib/utils'
import { EmptyState, VerdictStamp } from '../ui'

const nodes = [
  { state: 'SESSION_HANDSHAKE', label: 'Handshake', code: 'T−', position: 8 },
  { state: 'REVOCATION_DISPATCHED', label: 'Revoke T0', code: 'T0', position: 28 },
  { state: 'CUTOFF_HOLD', label: 'DB commit T1', code: 'T1', position: 48 },
  { state: 'CANARY_PROBE', label: 'Canary sent', code: 'T2', position: 72 },
  { state: 'VERDICT_COMPUTATION', label: 'Verdict', code: 'T3', position: 92 },
]

const stateOrder: Record<string, number> = {
  QUEUED: 0,
  INIT: 1,
  SESSION_HANDSHAKE: 2,
  REVOCATION_DISPATCHED: 3,
  CUTOFF_HOLD: 4,
  CANARY_PROBE: 5,
  VERDICT_COMPUTATION: 6,
  VERDICT_READY: 7,
  COMPLETED: 7,
  FAILED: 7,
}

export function ExposureRaceBar() {
  const { state, progress, activeExperimentId, activeFrames, runStartedAt, verdict, stress } = useTelemetry()

  const reached = stateOrder[state] ?? 0
  const cutoffFrame = activeFrames.filter((frame) => frame.event_type === 'cutoff_progress').at(-1)
  const phase = String((cutoffFrame?.data as Record<string, unknown> | undefined)?.phase || '')
  const observationProgress = phase === 'observation' ? progress : 0

  const trackPercent = useMemo(() => {
    if (verdict || reached >= 7) return 100
    if (state === 'CANARY_PROBE') return Math.min(90, 72 + observationProgress * 0.16)
    if (state === 'CUTOFF_HOLD') return 48 + progress * 0.22
    if (reached >= 6) return 92
    if (reached >= 5) return 72
    if (reached >= 4) return 48
    if (reached >= 3) return 28
    if (reached >= 2) return 8
    return 2
  }, [state, verdict, reached, progress, observationProgress])

  const cutoffSeconds = Number(
    (activeFrames[0]?.data as Record<string, unknown> | undefined)?.cutoff_seconds ?? 1.5,
  )

  const nodeTimes = useMemo(() => {
    const lookup: Record<string, string> = {}
    for (const frame of activeFrames) {
      if (nodes.some((node) => node.state === frame.state) && !lookup[frame.state]) {
        lookup[frame.state] = frame.timestamp
      }
    }
    return lookup
  }, [activeFrames])

  const verdictTime = activeFrames.filter((frame) => frame.event_type === 'verdict_ready').at(-1)?.timestamp

  if (activeExperimentId === null) {
    return (
      <section className="panel p-6 sm:p-7">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.26em] text-emerald-300/55">Time domain</p>
            <h2 className="mt-2 font-display text-2xl font-bold tracking-[-0.03em] text-white">Exposure Race</h2>
          </div>
          <span className="flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.16em] text-white/25">
            <Clock3 size={12} /> No active clock
          </span>
        </div>
        <EmptyState
          title="The exposure clock is idle"
          description="Launch an experiment to pin the revocation, commit, canary and verdict nodes on the live millisecond track."
          icon={<ShieldCheck size={16} />}
        />
      </section>
    )
  }

  return (
    <section className="panel relative overflow-hidden p-6 sm:p-7">
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(90deg,rgba(52,211,153,0.025),transparent_70%)]" />
      <div className="relative">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.26em] text-emerald-300/55">
              Experiment #{activeExperimentId} / time domain
            </p>
            <h2 className="mt-2 font-display text-2xl font-bold tracking-[-0.03em] text-white">
              Exposure Race
            </h2>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-white/30">
              Δt {formatMs(verdict?.latency_breakdown?.total_delta_ms ?? null)}
            </span>
            <VerdictStamp verdict={verdict?.verdict ?? null} compact />
          </div>
        </div>

        <div className="mt-6 mb-3 flex items-center justify-between font-mono text-[8px] uppercase tracking-[0.12em] text-white/20">
          <span>0.0 s</span>
          <span>cutoff window · {cutoffSeconds.toFixed(1)} s</span>
        </div>

        <div className="px-1">
          <div className="relative h-[3px] rounded-full bg-white/[0.07]">
            <motion.div
              className={cn(
                'absolute inset-y-0 left-0 rounded-full',
                verdict?.verdict === 'FAIL'
                  ? 'bg-gradient-to-r from-[#E5A93C] via-[#F43F5E] to-[#EF4444] shadow-[0_0_18px_rgba(244,63,94,0.45)]'
                  : 'bg-gradient-to-r from-[#E5A93C] via-[#34D399] to-[#10B981] shadow-[0_0_18px_rgba(52,211,153,0.3)]',
              )}
              animate={{ width: `${trackPercent}%` }}
              transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
            />
            {nodes.map((node, index) => {
              const active = reached >= index + 2 || Boolean(verdict)
              const stamp = nodeTimes[node.state]
              const offsetMs =
                stamp && runStartedAt
                  ? Math.max(0, Math.round(new Date(stamp).getTime() - new Date(runStartedAt).getTime()))
                  : null
              return (
                <div
                  key={node.label}
                  className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
                  style={{ left: `${node.position}%` }}
                >
                  <motion.span
                    initial={false}
                    animate={{
                      scale: active ? 1 : 0.8,
                      backgroundColor: active
                        ? verdict?.verdict === 'FAIL' && index >= 3
                          ? '#F43F5E'
                          : '#34D399'
                        : '#1C2524',
                      boxShadow: active ? '0 0 14px rgba(52,211,153,0.35)' : 'none',
                    }}
                    className="relative z-10 flex h-3 w-3 items-center justify-center rounded-full border-2 border-[#0B1311]"
                  >
                    {active && <Circle size={4} fill="currentColor" className="text-[#050807]" />}
                  </motion.span>
                  <div className="absolute left-1/2 top-5 w-28 -translate-x-1/2 text-center">
                    <p className={cn('text-[9px] font-medium', active ? 'text-white/70' : 'text-white/25')}>
                      {node.label}
                    </p>
                    <p className="mt-1 font-mono text-[8px] uppercase tracking-[0.12em] text-white/22">
                      {offsetMs !== null ? `+${offsetMs} ms` : node.code}
                    </p>
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        <div className="mt-16 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.055] pt-4">
          <div className="flex items-center gap-4 font-mono text-[9px] uppercase tracking-[0.12em] text-white/28">
            <span>Started {formatClock(runStartedAt)}</span>
            {stress && <span>p95 {formatMs(stress.p95_ms)}</span>}
            {verdictTime && <span>Closed {formatClock(verdictTime)}</span>}
          </div>
          <span className={cn('font-mono text-[9px] uppercase tracking-[0.14em]', verdict?.verdict === 'FAIL' ? 'text-rose-300/80' : 'text-emerald-300/60')}>
            {trackPercent.toFixed(0)}% evidence captured
          </span>
        </div>
      </div>
    </section>
  )
}
