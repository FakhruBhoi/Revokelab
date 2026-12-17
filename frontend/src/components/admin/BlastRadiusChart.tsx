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
import { BarChart3 } from 'lucide-react'
import type { StressReport } from '../../types/telemetry'
import { formatMs } from '../../lib/utils'
import { EmptyState } from '../ui'

export function BlastRadiusChart({ stress }: { stress?: StressReport | null }) {
  const data = [
    { name: 'p50', ms: stress?.p50_ms ?? 0, fill: '#34D399' },
    { name: 'p95', ms: stress?.p95_ms ?? 0, fill: '#E5A93C' },
    { name: 'MAX', ms: stress?.max_ms ?? 0, fill: '#F43F5E' },
  ]
  const hasData = Boolean(stress && (stress.p50_ms !== null || stress.p95_ms !== null || stress.max_ms !== null))

  if (!hasData) {
    return (
      <EmptyState
        title="No blast-radius sample"
        description="Run the blast_radius experiment to collect p50, p95 and peak revocation latency across concurrent sessions."
        icon={<BarChart3 size={16} />}
      />
    )
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-white/30">
          {stress?.sessions} concurrent sessions
        </span>
        <span className="rounded-full border border-emerald-400/15 bg-emerald-400/[0.04] px-2.5 py-1 font-mono text-[8px] uppercase tracking-[0.12em] text-emerald-300/60">
          basis · {stress?.latency_basis?.replaceAll('_', ' ') ?? '—'}
        </span>
      </div>
      <div className="h-[270px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 10, right: 4, left: -20, bottom: 0 }}>
            <defs>
              <linearGradient id="blast-emerald" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#34D399" stopOpacity={0.95} />
                <stop offset="100%" stopColor="#10B981" stopOpacity={0.25} />
              </linearGradient>
              <linearGradient id="blast-gold" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#F59E0B" stopOpacity={0.95} />
                <stop offset="100%" stopColor="#E5A93C" stopOpacity={0.2} />
              </linearGradient>
              <linearGradient id="blast-crimson" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#F43F5E" stopOpacity={0.95} />
                <stop offset="100%" stopColor="#EF4444" stopOpacity={0.18} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="rgba(255,255,255,0.055)" strokeDasharray="2 6" vertical={false} />
            <XAxis
              dataKey="name"
              axisLine={false}
              tickLine={false}
              tick={{ fill: 'rgba(255,255,255,0.35)', fontSize: 9, fontFamily: 'JetBrains Mono' }}
              dy={8}
            />
            <YAxis
              axisLine={false}
              tickLine={false}
              tick={{ fill: 'rgba(255,255,255,0.22)', fontSize: 8, fontFamily: 'JetBrains Mono' }}
              tickFormatter={(value: number) => `${value}ms`}
            />
            <Tooltip
              cursor={{ fill: 'rgba(255,255,255,0.025)' }}
              contentStyle={{
                background: 'rgba(7,16,14,0.96)',
                border: '1px solid rgba(52,211,153,0.16)',
                borderRadius: 10,
                fontFamily: 'JetBrains Mono',
                fontSize: 10,
                color: '#F1F5F9',
              }}
              formatter={(value) => [formatMs(Number(value)), 'Revocation latency']}
              labelStyle={{ color: 'rgba(255,255,255,0.4)', fontSize: 9, textTransform: 'uppercase' }}
            />
            <Bar dataKey="ms" radius={[6, 6, 0, 0]} maxBarSize={62}>
              {data.map((entry, index) => (
                <Cell
                  key={entry.name}
                  fill={
                    index === 0
                      ? 'url(#blast-emerald)'
                      : index === 1
                        ? 'url(#blast-gold)'
                        : 'url(#blast-crimson)'
                  }
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2 border-t border-white/[0.055] pt-3">
        {[
          ['Leaked sessions', stress?.leaked_sessions_count ?? 0],
          ['Notices received', stress?.sessions_with_notice ?? 0],
          ['Sample size', stress?.sessions ?? 0],
        ].map(([label, value]) => (
          <div key={String(label)}>
            <p className="font-mono text-[7px] uppercase tracking-[0.16em] text-white/22">{label}</p>
            <p className="mt-1 font-mono text-xs text-white/60">{value}</p>
          </div>
        ))}
      </div>
    </div>
  )
}
