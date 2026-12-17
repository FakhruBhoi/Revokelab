import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronRight,
  Code2,
  X,
} from 'lucide-react'
import { useEffect, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { useTelemetry } from '../../context/TelemetryContext'
import { cn, formatMs, formatUtc } from '../../lib/utils'
import { EmptyState, LatencyBars, VerdictStamp } from '../ui'

const machineStates = [
  'SESSION_HANDSHAKE',
  'REVOCATION_DISPATCHED',
  'CUTOFF_HOLD',
  'CANARY_PROBE',
  'VERDICT_COMPUTATION',
]

const stateRank: Record<string, number> = {
  QUEUED: 0,
  INIT: 0,
  SESSION_HANDSHAKE: 1,
  REVOCATION_DISPATCHED: 2,
  CUTOFF_HOLD: 3,
  CANARY_PROBE: 4,
  VERDICT_COMPUTATION: 5,
  VERDICT_READY: 5,
  COMPLETED: 5,
  FAILED: 5,
}

export function BackendXRayDrawer({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const { packets, state, activeExperimentId, verdict, connectionState, activeFrames } = useTelemetry()

  useEffect(() => {
    if (!open) return
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [open, onClose])

  const rank = stateRank[state] ?? 0
  const latestEvent = activeFrames.at(-1)
  const packetsToShow = useMemo(() => packets.slice(0, 50), [packets])

  return createPortal(
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            key="xray-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-[90] bg-[#020403]/72 backdrop-blur-sm"
          />
          <motion.aside
            key="xray-drawer"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            className="obsidian-surface fixed inset-y-0 right-0 z-[91] flex w-full max-w-[620px] flex-col border-l border-emerald-400/12 bg-[#07100e]/95 shadow-[-30px_0_90px_rgba(0,0,0,0.55)] backdrop-blur-2xl"
            role="dialog"
            aria-modal="true"
            aria-label="Backend X-Ray"
          >
            <header className="flex items-start justify-between gap-5 border-b border-white/[0.06] px-6 py-5 sm:px-7">
              <div>
                <p className="font-mono text-[8px] uppercase tracking-[0.26em] text-emerald-300/55">
                  Raw transport / live stream
                </p>
                <div className="mt-2 flex items-center gap-3">
                  <h2 className="font-display text-2xl font-bold tracking-[-0.035em] text-white">
                    Backend X-Ray
                  </h2>
                  <VerdictStamp
                    verdict={verdict?.verdict ?? null}
                    compact
                    pendingLabel={activeExperimentId ? 'IN PROGRESS' : 'IDLE'}
                  />
                </div>
                <p className="mt-2 font-mono text-[9px] text-white/28">
                  Experiment {activeExperimentId ? `#${activeExperimentId}` : '—'} · WS {connectionState}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Backend X-Ray"
                className="icon-button"
              >
                <X size={16} />
              </button>
            </header>

            <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-7" data-lenis-prevent>
              <div className="mb-7">
                <p className="mb-4 font-mono text-[8px] uppercase tracking-[0.22em] text-white/30">
                  State machine
                </p>
                <div className="space-y-0">
                  {machineStates.map((machineState, index) => {
                    const passed = rank > index + 1 || Boolean(verdict)
                    const current = rank === index + 1 && !verdict
                    return (
                      <div key={machineState} className="relative flex gap-3 pb-5 last:pb-0">
                        {index < machineStates.length - 1 && (
                          <span className="absolute left-[7px] top-4 h-full w-px bg-white/[0.07]">
                            <span
                              className={cn(
                                'block w-full bg-emerald-400/50 transition-all duration-700',
                                passed ? 'h-full' : current ? 'h-1/2' : 'h-0',
                              )}
                            />
                          </span>
                        )}
                        <span
                          className={cn(
                            'relative z-10 mt-1 h-[15px] w-[15px] shrink-0 rounded-full border-2 border-[#07100e]',
                            passed
                              ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.45)]'
                              : current
                                ? 'animate-pulse bg-[#E5A93C]'
                                : 'bg-[#1C2524]',
                          )}
                        />
                        <div className="flex min-w-0 flex-1 items-start justify-between gap-3">
                          <div>
                            <p
                              className={cn(
                                'font-mono text-[10px] uppercase tracking-[0.14em]',
                                passed || current ? 'text-white/75' : 'text-white/25',
                              )}
                            >
                              {machineState.replaceAll('_', ' ')}
                            </p>
                            {current && latestEvent?.message && (
                              <p className="mt-1 text-[10px] leading-4 text-white/35">
                                {latestEvent.message}
                              </p>
                            )}
                          </div>
                          <span className="font-mono text-[8px] text-white/20">
                            {passed ? 'OK' : current ? 'ACTIVE' : 'WAIT'}
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="mb-7 rounded-2xl border border-white/[0.06] bg-black/15 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <p className="font-mono text-[8px] uppercase tracking-[0.22em] text-white/30">
                    Latency decomposition
                  </p>
                  <span className="font-mono text-[9px] text-[#E5A93C]">
                    {formatMs(verdict?.latency_breakdown?.total_delta_ms ?? null)}
                  </span>
                </div>
                <LatencyBars breakdown={verdict?.latency_breakdown ?? null} />
              </div>

              <div className="mb-3 flex items-center justify-between">
                <p className="font-mono text-[8px] uppercase tracking-[0.22em] text-white/30">
                  HTTP / WS packet log
                </p>
                <span className="font-mono text-[8px] text-white/22">{packets.length} frames</span>
              </div>

              {packetsToShow.length === 0 ? (
                <EmptyState
                  title="No packets captured yet"
                  description="The X-Ray listens to the local controller WebSocket. Start a run to stream handshakes, commits, canaries and probes."
                  icon={<Code2 size={16} />}
                />
              ) : (
                <div className="overflow-hidden rounded-xl border border-white/[0.055]">
                  <div className="grid grid-cols-[38px_1fr_46px] gap-2 border-b border-white/[0.055] bg-white/[0.02] px-3 py-2 font-mono text-[7px] uppercase tracking-[0.16em] text-white/22">
                    <span>Dir</span>
                    <span>Frame / timeline</span>
                    <span className="text-right">Code</span>
                  </div>
                  <div className="divide-y divide-white/[0.04]">
                    {packetsToShow.map((packet, index) => (
                      <div
                        key={`${packet.created_at}-${index}`}
                        className="grid grid-cols-[38px_1fr_46px] gap-2 bg-black/[0.06] px-3 py-2.5 transition-colors hover:bg-white/[0.025]"
                      >
                        <span className="pt-0.5">
                          {packet.direction === 'OUTBOUND' ? (
                            <ArrowUpRight size={12} className="text-[#E5A93C]/75" />
                          ) : (
                            <ArrowDownLeft size={12} className="text-emerald-300/65" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-mono text-[9px] text-white/65">{packet.summary}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[7px] text-white/22">
                            <span className={packet.channel === 'REALTIME' ? 'text-emerald-300/40' : 'text-[#E5A93C]/40'}>
                              {packet.channel}
                            </span>
                            <span>{formatUtc(packet.created_at).slice(11)}</span>
                            {packet.latency_ms !== null && <span>{formatMs(packet.latency_ms)}</span>}
                          </div>
                        </div>
                        <span
                          className={cn(
                            'self-start pt-0.5 text-right font-mono text-[9px]',
                            packet.status_code && packet.status_code >= 400
                              ? 'text-rose-300/75'
                              : packet.status_code && packet.status_code >= 200
                                ? 'text-emerald-300/65'
                                : 'text-white/25',
                          )}
                        >
                          {packet.status_code ?? '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <footer className="flex items-center justify-between border-t border-white/[0.06] px-6 py-4 font-mono text-[8px] uppercase tracking-[0.14em] text-white/22 sm:px-7">
              <span className="flex items-center gap-1.5">
                <span className="h-1 w-1 rounded-full bg-emerald-400" />
                {connectionState === 'live' ? 'WebSocket attached' : 'Reconnecting'}
              </span>
              <button type="button" onClick={onClose} className="flex items-center gap-1 text-white/40 hover:text-white/70">
                Close <ChevronRight size={11} />
              </button>
            </footer>
          </motion.aside>
        </>
      )}
    </AnimatePresence>,
    document.body,
  )
}
