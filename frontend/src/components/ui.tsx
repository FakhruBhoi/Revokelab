import { motion } from 'framer-motion'
import { AlertTriangle, LoaderCircle, ShieldQuestion } from 'lucide-react'
import type { ReactNode } from 'react'
import type { LatencyBreakdown, Verdict } from '../types/telemetry'
import { cn, formatMs } from '../lib/utils'

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn('font-mono text-[9px] uppercase tracking-[0.26em] text-emerald-300/55', className)}>
      {children}
    </p>
  )
}

export function SectionTitle({
  eyebrow,
  title,
  description,
  action,
  className,
}: {
  eyebrow?: string
  title: ReactNode
  description?: string
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-end justify-between gap-5', className)}>
      <div className="max-w-2xl">
        {eyebrow && <Eyebrow className="mb-3">{eyebrow}</Eyebrow>}
        <h2 className="font-display text-3xl font-bold leading-[0.98] tracking-[-0.035em] text-[#F1F5F9] sm:text-4xl">
          {title}
        </h2>
        {description && <p className="mt-3 max-w-xl text-sm leading-6 text-[#94A3B8]">{description}</p>}
      </div>
      {action}
    </div>
  )
}

export function VerdictStamp({
  verdict,
  compact = false,
  pendingLabel,
}: {
  verdict: Verdict | null | undefined
  compact?: boolean
  pendingLabel?: string
}) {
  if (!verdict) {
    const idle = pendingLabel?.toUpperCase() === 'IDLE' || pendingLabel?.toUpperCase() === 'WAITING'
    return (
      <span className={cn('verdict-stamp verdict-idle', compact && 'verdict-compact')}>
        {idle ? (
          <span className="h-1.5 w-1.5 rounded-full bg-white/30" />
        ) : (
          <LoaderCircle size={compact ? 11 : 13} className="animate-spin" />
        )}
        {pendingLabel ?? (compact ? 'LIVE' : 'IN PROGRESS')}
      </span>
    )
  }
  return (
    <span
      className={cn(
        'verdict-stamp',
        verdict === 'PASS' && 'verdict-pass',
        verdict === 'FAIL' && 'verdict-fail',
        verdict === 'INCONCLUSIVE' && 'verdict-inconclusive',
        compact && 'verdict-compact',
      )}
    >
      {verdict === 'PASS' && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
      {verdict === 'FAIL' && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-400" />}
      {verdict === 'INCONCLUSIVE' && <ShieldQuestion size={compact ? 11 : 13} />}
      {verdict}
    </span>
  )
}

export function LatencyBars({
  breakdown,
  compact = false,
}: {
  breakdown?: LatencyBreakdown | Record<string, number> | null
  compact?: boolean
}) {
  const network = Number(breakdown?.network_ms || 0)
  const database = Number(breakdown?.db_commit_ms || 0)
  const enforcement = Number(breakdown?.enforcement_ms || 0)
  const total = Math.max(1, network + database + enforcement)
  const segments = [
    { label: 'Network', value: network, color: 'bg-[#E5A93C]' },
    { label: 'DB commit', value: database, color: 'bg-[#34D399]' },
    { label: 'Enforcement', value: enforcement, color: 'bg-[#F43F5E]' },
  ]

  return (
    <div>
      <div
        className={cn(
          'flex w-full overflow-hidden rounded-full bg-white/[0.055]',
          compact ? 'h-1.5' : 'h-2.5',
        )}
        role="img"
        aria-label="Latency breakdown"
      >
        {segments.map((segment) => (
          <motion.span
            key={segment.label}
            initial={{ width: 0 }}
            animate={{ width: `${(segment.value / total) * 100}%` }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
            className={cn(segment.color, 'h-full first:rounded-l-full last:rounded-r-full')}
          />
        ))}
      </div>
      {!compact && (
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5">
          {segments.map((segment) => (
            <span key={segment.label} className="flex items-center gap-1.5 text-[10px] text-white/45">
              <span className={cn('h-1.5 w-1.5 rounded-full', segment.color)} />
              {segment.label}
              <span className="font-mono text-white/70">{formatMs(segment.value)}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

export function Spinner({ className }: { className?: string }) {
  return <LoaderCircle size={16} className={cn('animate-spin', className)} />
}

export function EmptyState({
  title,
  description,
  icon,
}: {
  title: string
  description: string
  icon?: ReactNode
}) {
  return (
    <div className="flex min-h-[180px] flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.08] bg-black/10 px-6 text-center">
      <span className="mb-4 flex h-10 w-10 items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.025] text-white/30">
        {icon ?? <AlertTriangle size={16} />}
      </span>
      <p className="text-sm font-medium text-white/75">{title}</p>
      <p className="mt-1.5 max-w-sm text-xs leading-5 text-white/35">{description}</p>
    </div>
  )
}

export function InlineError({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <div className="flex items-start gap-2 rounded-xl border border-rose-400/20 bg-rose-400/[0.055] px-3 py-2.5 text-[11px] leading-5 text-rose-200/85">
      <AlertTriangle size={13} className="mt-0.5 shrink-0" />
      {message}
    </div>
  )
}

export function StatusDot({ live, label }: { live: boolean; label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.18em] text-white/45">
      <span className="relative flex h-1.5 w-1.5">
        {live && (
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
        )}
        <span
          className={cn(
            'relative h-1.5 w-1.5 rounded-full',
            live ? 'bg-emerald-400' : 'bg-white/25',
          )}
        />
      </span>
      {label ?? (live ? 'Live' : 'Idle')}
    </span>
  )
}
