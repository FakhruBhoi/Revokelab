import { motion } from 'framer-motion'
import { Check, CloudCog, LoaderCircle, RadioTower, ShieldCheck, TimerReset } from 'lucide-react'
import { useState, type ElementType } from 'react'
import { useTelemetry } from '../../context/TelemetryContext'
import { cn, formatMode } from '../../lib/utils'
import type { SecurityMode } from '../../types/telemetry'
import { CleanMediaFrame } from '../CleanMediaFrame'
import { InlineError } from '../ui'

const modes: Array<{
  id: SecurityMode
  label: string
  short: string
  description: string
  icon: ElementType
}> = [
  {
    id: 'strict_rls',
    label: 'Strict RLS',
    short: 'Enforced',
    description: 'Row level policies reject post-revocation reads and writes at the database edge.',
    icon: ShieldCheck,
  },
  {
    id: 'vulnerable_public_stream',
    label: 'Public stream',
    short: 'Exposed',
    description: 'The realtime stream remains permissive. Post-cutoff canaries can reach the target.',
    icon: RadioTower,
  },
  {
    id: 'cached_ttl_sim',
    label: 'Cached TTL',
    short: 'Delayed',
    description: 'A cached grant survives revocation until the simulated TTL expires.',
    icon: TimerReset,
  },
]

export function ChaosSwitchCard({ compact = false }: { compact?: boolean }) {
  const { cloudMode, modeBusy, changeSecurityMode, health } = useTelemetry()
  const [localError, setLocalError] = useState<string | null>(null)
  const activeMode = modes.find((mode) => mode.id === cloudMode)

  const switchMode = async (mode: SecurityMode) => {
    if (mode === cloudMode || modeBusy) return
    setLocalError(null)
    try {
      await changeSecurityMode(mode)
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : 'Could not switch security mode.')
    }
  }

  return (
    <section className={cn('panel relative overflow-hidden', compact ? 'p-5' : 'p-6 sm:p-7')}>
      <div className="chaos-orb pointer-events-none absolute -right-8 -top-8 h-56 w-56 opacity-[0.18]">
        <CleanMediaFrame
          src="/media/admin_shield_pulse.mp4"
          alt="Admin shield pulse"
          className="h-full w-full rounded-full"
          mediaClassName="mix-blend-screen saturate-50"
          fallback={
            <div className="absolute inset-0 rounded-full bg-[radial-gradient(circle,rgba(52,211,153,0.32),transparent_68%)] ring-1 ring-emerald-300/10" />
          }
        />
      </div>
      {!compact && (
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(135deg,rgba(52,211,153,0.045),transparent_45%)]" />
      )}

      <div className="relative">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.26em] text-emerald-300/55">
              Cloud enforcement / live
            </p>
            <h2 className={cn('mt-2 font-display font-bold tracking-[-0.03em] text-white', compact ? 'text-xl' : 'text-2xl')}>
              Chaos Switch
            </h2>
          </div>
          <span className="flex items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-400/[0.06] px-2.5 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-emerald-300/85">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
            {compact ? activeMode?.label ?? 'Live' : formatMode(cloudMode)}
          </span>
        </div>

        <div className={cn('mt-6 grid gap-2', compact ? 'grid-cols-1' : 'sm:grid-cols-3')}>
          {modes.map((mode) => {
            const active = cloudMode === mode.id
            const Icon = mode.icon
            return (
              <button
                key={mode.id}
                type="button"
                disabled={modeBusy}
                onClick={() => void switchMode(mode.id)}
                className={cn('mode-button group', active && 'mode-button-active')}
              >
                <span
                  className={cn(
                    'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors',
                    active
                      ? 'border-[#E5A93C]/30 bg-[#E5A93C]/10 text-[#E5A93C]'
                      : 'border-white/[0.07] bg-black/15 text-white/35 group-hover:text-white/65',
                  )}
                >
                  <Icon size={14} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span
                      className={cn(
                        'block text-left text-[11px] font-semibold',
                        active ? 'text-white' : 'text-white/65',
                      )}
                    >
                      {mode.label}
                    </span>
                    {active && <Check size={11} className="shrink-0 text-[#E5A93C]" />}
                  </span>
                  <span className="mt-1 block text-left text-[9px] leading-4 text-white/30">
                    {compact ? mode.description : mode.short}
                  </span>
                </span>
              </button>
            )
          })}
        </div>

        {!compact && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.055] pt-4">
            <p className="flex items-center gap-2 text-[10px] text-white/35">
              <CloudCog size={12} className="text-emerald-300/50" />
              Changes commit directly to <span className="font-mono text-white/60">cloud_security_config</span>.
            </p>
            <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-white/25">
              {modeBusy ? (
                <span className="flex items-center gap-1.5 text-[#E5A93C]">
                  <LoaderCircle size={10} className="animate-spin" /> Writing
                </span>
              ) : (
                `${Math.round(health?.cloud.latency_ms ?? 0)} ms cloud`
              )}
            </span>
          </div>
        )}
        {localError && <div className="mt-4"><InlineError message={localError} /></div>}
      </div>
    </section>
  )
}
