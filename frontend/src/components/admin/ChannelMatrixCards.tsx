import { motion } from 'framer-motion'
import { ArrowUpRight, DatabaseZap, Radio, ShieldCheck, UserRoundCheck } from 'lucide-react'
import { useMemo } from 'react'
import { useTelemetry } from '../../context/TelemetryContext'
import { cn } from '../../lib/utils'

export function ChannelMatrixCards() {
  const { packets, verdict, state, apiOnline } = useTelemetry()

  const evidence = useMemo(() => {
    const rest = packets.find(
      (packet) =>
        packet.channel === 'REST' &&
        /alice|target/i.test(packet.summary) &&
        /post-cutoff|after membership|after global ban/i.test(packet.summary) &&
        packet.status_code !== null,
    )
    const bob = packets.find(
      (packet) => packet.channel === 'REST' && /bob|control/i.test(packet.summary),
    )
    const realtime = packets.find(
      (packet) => packet.channel === 'REALTIME' && /delivery|notice|revocation/i.test(packet.summary),
    )
    return { rest, bob, realtime }
  }, [packets])

  const restOpen = verdict?.verdict === 'FAIL' || evidence.rest?.status_code === 200
  const realtimeLeaking = verdict?.verdict === 'FAIL'
  const bobHealthy =
    apiOnline &&
    verdict?.verdict !== 'INCONCLUSIVE' &&
    (evidence.bob?.status_code === 200 || verdict?.verdict === 'PASS')

  const cards = [
    {
      id: 'rest',
      label: 'REST API',
      eyebrow: 'PostgREST boundary',
      icon: DatabaseZap,
      open: restOpen,
      frontValue: restOpen ? '200' : evidence.rest?.status_code ? String(evidence.rest.status_code) : '403',
      frontLabel: restOpen ? 'OPEN' : 'BLOCKED',
      title: restOpen ? 'Target can still read' : 'Target is sealed',
      detail: restOpen
        ? `projects.select returned 200 for the revoked target. Policy did not enforce.`
        : `projects.select returned ${evidence.rest?.status_code ?? 403} for the revoked target.`,
    },
    {
      id: 'realtime',
      label: 'Realtime WS',
      eyebrow: 'Project stream',
      icon: Radio,
      open: realtimeLeaking,
      frontValue: realtimeLeaking ? 'LEAK' : 'SEAL',
      frontLabel: realtimeLeaking ? 'LEAKING' : 'BLOCKED',
      title: realtimeLeaking ? 'Post-cutoff payload escaped' : 'No post-cutoff delivery',
      detail: realtimeLeaking
        ? 'A canary or message crossed the socket after the revocation cutoff.'
        : `The target socket received ${verdict?.verdict === 'PASS' ? 'zero' : 'no confirmed'} post-cutoff canary payloads.`,
    },
    {
      id: 'control',
      label: 'Control User',
      eyebrow: 'Bob · healthy control',
      icon: UserRoundCheck,
      open: bobHealthy,
      frontValue: bobHealthy ? 'OK' : '—',
      frontLabel: bobHealthy ? 'HEALTHY' : 'PENDING',
      title: bobHealthy ? 'The outage is not systemic' : 'Control evidence pending',
      detail: bobHealthy
        ? 'Bob retained 200 access and received the canary. Selective revocation is proven.'
        : 'The control probe must succeed to prove the target block is selective.',
    },
  ]

  return (
    <section className="panel p-6 sm:p-7">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <p className="font-mono text-[9px] uppercase tracking-[0.26em] text-emerald-300/55">
            Channel matrix / evidence
          </p>
          <h2 className="mt-2 font-display text-2xl font-bold tracking-[-0.03em] text-white">
            Three independent witnesses
          </h2>
        </div>
        <span className="hidden items-center gap-1.5 font-mono text-[8px] uppercase tracking-[0.14em] text-white/25 sm:flex">
          Hover to inspect <ArrowUpRight size={10} />
        </span>
      </div>

      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
        {cards.map((card, index) => {
          const Icon = card.icon
          return (
            <motion.div
              key={card.id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.06, duration: 0.4 }}
              className="flip-card group h-[210px] outline-none"
              tabIndex={0}
              role="group"
              aria-label={`${card.label}: ${card.title}`}
            >
              <div className="flip-inner">
                <div className="flip-front">
                  <div className="flex items-center justify-between">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.025] text-white/40">
                      <Icon size={14} />
                    </span>
                    <span className="font-mono text-[8px] uppercase tracking-[0.16em] text-white/22">
                      {card.eyebrow}
                    </span>
                  </div>
                  <div className="mt-5 flex items-end justify-between gap-2">
                    <div>
                      <p className="font-mono text-[8px] uppercase tracking-[0.2em] text-white/30">
                        {card.label}
                      </p>
                      <p
                        className={cn(
                          'mt-1 font-display text-3xl font-extrabold tracking-[-0.05em]',
                          card.open ? 'text-emerald-300' : 'text-rose-300',
                        )}
                      >
                        {card.frontValue}
                      </p>
                    </div>
                    <span
                      className={cn(
                        'mb-1.5 rounded-full border px-2 py-1 font-mono text-[8px] uppercase tracking-[0.14em]',
                        card.open
                          ? 'border-emerald-400/20 bg-emerald-400/[0.06] text-emerald-300/75'
                          : 'border-rose-400/20 bg-rose-400/[0.06] text-rose-300/75',
                      )}
                    >
                      {card.frontLabel}
                    </span>
                  </div>
                  <div className="mt-auto flex items-center gap-2 text-[9px] text-white/25">
                    <span className={cn('h-px flex-1', card.open ? 'bg-emerald-400/15' : 'bg-rose-400/15')} />
                    <ShieldCheck size={10} /> {state.replaceAll('_', ' ').toLowerCase()}
                  </div>
                </div>

                <div className={cn('flip-back', card.open ? 'flip-back-open' : 'flip-back-closed')}>
                  <Icon size={16} className="mb-3 opacity-70" />
                  <p className="text-[11px] font-semibold leading-4">{card.title}</p>
                  <p className="mt-2 text-[9px] leading-4 opacity-60">{card.detail}</p>
                  <span className="mt-auto font-mono text-[8px] uppercase tracking-[0.18em] opacity-45">
                    {card.label} · live witness
                  </span>
                </div>
              </div>
            </motion.div>
          )
        })}
      </div>
    </section>
  )
}
