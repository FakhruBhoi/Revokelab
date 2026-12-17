import { motion } from 'framer-motion'
import { Activity, Check, LoaderCircle, Play, RotateCw, Skull, Users } from 'lucide-react'
import { useState, type CSSProperties, type ElementType } from 'react'
import { useTelemetry } from '../../context/TelemetryContext'
import { api } from '../../lib/api'
import { cn } from '../../lib/utils'
import type { ExperimentMode } from '../../types/telemetry'
import { InlineError } from '../ui'

const experimentModes: Array<{
  id: ExperimentMode
  label: string
  caption: string
  icon: ElementType
}> = [
  {
    id: 'standard',
    label: 'Standard',
    caption: 'Revoke, hold, inject, verify',
    icon: Activity,
  },
  {
    id: 'zombie_token',
    label: 'Zombie token',
    caption: '401 vs 403 after global ban',
    icon: Skull,
  },
  {
    id: 'blast_radius',
    label: 'Blast radius',
    caption: 'Concurrent sessions at scale',
    icon: Users,
  },
]

const terminalStates = new Set(['FAILED', 'COMPLETED', 'VERDICT_READY'])

export function ExperimentLauncher({ compact = false }: { compact?: boolean }) {
  const { cloudMode, activeExperimentId, state, verdict, beginExperiment } = useTelemetry()
  const [mode, setMode] = useState<ExperimentMode>('standard')
  const [cutoff, setCutoff] = useState(1.5)
  const [concurrency, setConcurrency] = useState(5)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [queued, setQueued] = useState<number | null>(null)

  const running =
    activeExperimentId !== null && !verdict && !terminalStates.has(state) && state !== 'IDLE'
  const locked = busy || running

  const execute = async () => {
    setBusy(true)
    setError(null)
    try {
      const response = await api.runExperiment({
        mode,
        cutoff_seconds: cutoff,
        concurrency,
        security_mode: cloudMode ?? undefined,
      })
      setQueued(response.experiment_id)
      beginExperiment(response.experiment_id)
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : 'The run was rejected.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={cn('panel relative overflow-hidden', compact ? 'p-5' : 'p-6 sm:p-7')}>
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(135deg,rgba(229,169,60,0.04),transparent_45%)]" />
      <div className="relative">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.26em] text-[#E5A93C]/65">
              Local controller / payload
            </p>
            <h2 className={cn('mt-2 font-display font-bold tracking-[-0.03em] text-white', compact ? 'text-xl' : 'text-2xl')}>
              Experiment Launcher
            </h2>
          </div>
          <span className="flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-black/20 px-2.5 py-1.5 font-mono text-[9px] uppercase tracking-[0.13em] text-white/35">
            <span className={cn('h-1.5 w-1.5 rounded-full', running ? 'animate-pulse bg-[#E5A93C]' : 'bg-white/20')} />
            {running ? 'Running' : 'Armed'}
          </span>
        </div>

        <div className={cn('mt-5 grid gap-2', compact ? 'grid-cols-1' : 'sm:grid-cols-3')}>
          {experimentModes.map((item) => {
            const Icon = item.icon
            const active = mode === item.id
            return (
              <button
                key={item.id}
                type="button"
                disabled={locked}
                onClick={() => setMode(item.id)}
                className={cn('experiment-mode', active && 'experiment-mode-active')}
              >
                <Icon size={15} className={active ? 'text-[#E5A93C]' : 'text-white/30'} />
                <span className="text-[11px] font-semibold">{item.label}</span>
                <span className="text-[9px] leading-4 text-white/30">{item.caption}</span>
                {active && (
                  <motion.span
                    layoutId="experiment-mode-dot"
                    className="absolute right-3 top-3 h-1 w-1 rounded-full bg-[#E5A93C] shadow-[0_0_8px_rgba(229,169,60,0.8)]"
                  />
                )}
              </button>
            )
          })}
        </div>

        <div className="mt-6 space-y-5">
          <div>
            <div className="mb-2.5 flex items-end justify-between">
              <label htmlFor="cutoff-range" className="font-mono text-[9px] uppercase tracking-[0.18em] text-white/40">
                Revocation cutoff
              </label>
              <span className="font-mono text-sm text-[#E5A93C]">
                {cutoff.toFixed(1)}<span className="text-[9px] text-white/30"> s</span>
              </span>
            </div>
            <input
              id="cutoff-range"
              type="range"
              min={0.5}
              max={5}
              step={0.1}
              value={cutoff}
              disabled={locked}
              onChange={(event) => setCutoff(Number(event.target.value))}
              className="lux-range w-full"
              style={{ '--range-progress': `${((cutoff - 0.5) / 4.5) * 100}%` } as CSSProperties}
            />
            <div className="mt-1.5 flex justify-between font-mono text-[8px] text-white/20">
              <span>0.5s</span>
              <span>Exposure window</span>
              <span>5.0s</span>
            </div>
          </div>

          <div>
            <div className="mb-2.5 flex items-center justify-between">
              <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-white/40">
                Concurrent sockets
              </span>
              <span className="font-mono text-[10px] text-white/55">{concurrency} sessions</span>
            </div>
            <div className="grid grid-cols-8 gap-1">
              {Array.from({ length: 8 }, (_, index) => index + 3).map((value) => (
                <button
                  key={value}
                  type="button"
                  disabled={locked}
                  onClick={() => setConcurrency(value)}
                  className={cn('session-chip', concurrency === value && 'session-chip-active')}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void execute()}
          disabled={locked}
          className="gold-button mt-6 w-full justify-between"
        >
          <span className="flex items-center gap-2">
            {busy ? <LoaderCircle size={15} className="animate-spin" /> : running ? <RotateCw size={15} className="animate-spin" /> : <Play size={14} fill="currentColor" />}
            {busy ? 'Arming run' : running ? 'Experiment in flight' : 'Execute run'}
          </span>
          <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-black/45">
            {running ? `#${activeExperimentId}` : 'Live cloud'}
          </span>
        </button>

        {running && (
          <div className="mt-3 flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.12em] text-white/30">
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
              {state.replaceAll('_', ' ')}
            </span>
            <span>Handshake secured</span>
          </div>
        )}

        {queued !== null && !running && (
          <p className="mt-3 flex items-center gap-1.5 text-[10px] text-emerald-300/55">
            <Check size={11} /> Experiment #{queued} accepted by the local controller.
          </p>
        )}
        {error && <div className="mt-4"><InlineError message={error} /></div>}
      </div>
    </section>
  )
}
