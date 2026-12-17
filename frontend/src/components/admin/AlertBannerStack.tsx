import { AnimatePresence, motion } from 'framer-motion'
import { BellRing, RadioTower, ShieldAlert, UserRound } from 'lucide-react'
import { useMemo } from 'react'
import { useTelemetry } from '../../context/TelemetryContext'
import { cn, formatMs, formatUtc } from '../../lib/utils'
import { CleanMediaFrame } from '../CleanMediaFrame'
import { VerdictStamp } from '../ui'

export function AlertBannerStack() {
  const { notifications, verdict, activeExperimentId } = useTelemetry()

  const { adminNotice, userNotice } = useMemo(() => {
    const admin = notifications.filter((item) => item.type === 'admin_notification').at(-1)
    const user = notifications.filter((item) => item.type === 'user_notification').at(-1)
    return { adminNotice: admin, userNotice: user }
  }, [notifications])

  const failure = verdict?.verdict === 'FAIL'
  const delta = verdict?.latency_breakdown?.total_delta_ms

  return (
    <section className="panel relative overflow-hidden">
      <AnimatePresence>
        {failure && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="pointer-events-none absolute inset-0"
          >
            <CleanMediaFrame
              src="/media/canary_leak_alert.mp4"
              alt="Canary leak alert"
              className="absolute inset-0 h-full w-full opacity-[0.14]"
              mediaClassName="saturate-0"
              fallback={
                <div className="absolute inset-0 bg-[radial-gradient(circle_at_70%_30%,rgba(244,63,94,0.24),transparent_58%)]" />
              }
            />
            <div className="absolute inset-0 bg-[linear-gradient(100deg,rgba(11,19,17,0.4),rgba(60,8,20,0.35))]" />
          </motion.div>
        )}
      </AnimatePresence>

      <div className="relative p-6 sm:p-7">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.26em] text-emerald-300/55">
              Bidirectional notifications / timestamped
            </p>
            <h2 className="mt-2 font-display text-2xl font-bold tracking-[-0.03em] text-white">
              Compliance Alerts
            </h2>
          </div>
          <div className="flex items-center gap-3">
            {delta !== undefined && (
              <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-white/30">
                Δt {formatMs(delta)}
              </span>
            )}
            <VerdictStamp
              verdict={verdict?.verdict ?? null}
              compact
              pendingLabel={activeExperimentId ? 'IN PROGRESS' : 'WAITING'}
            />
          </div>
        </div>

        <div className="grid gap-3 lg:grid-cols-2">
          <NoticeCard
            kind="admin"
            notice={adminNotice}
            failure={failure}
            experimentId={activeExperimentId}
          />
          <NoticeCard
            kind="user"
            notice={userNotice}
            failure={failure}
            experimentId={activeExperimentId}
          />
        </div>

        {!verdict && (
          <p className="mt-4 flex items-center gap-2 font-mono text-[8px] uppercase tracking-[0.14em] text-white/20">
            <BellRing size={10} />
            The controller emits both notices when the verdict commits.
          </p>
        )}
      </div>
    </section>
  )
}

function NoticeCard({
  kind,
  notice,
  failure,
  experimentId,
}: {
  kind: 'admin' | 'user'
  notice: ReturnType<typeof useTelemetry>['notifications'][number] | undefined
  failure: boolean
  experimentId: number | null
}) {
  const admin = kind === 'admin'
  const Icon = admin ? ShieldAlert : UserRound
  return (
    <motion.div
      layout
      className={cn(
        'relative overflow-hidden rounded-2xl border p-4 sm:p-5',
        admin
          ? failure
            ? 'border-rose-400/25 bg-rose-400/[0.055] shadow-[0_0_28px_rgba(244,63,94,0.14)]'
            : 'border-[#E5A93C]/15 bg-[#E5A93C]/[0.035]'
          : 'border-emerald-400/12 bg-emerald-400/[0.025]',
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <span
          className={cn(
            'flex items-center gap-2 font-mono text-[8px] uppercase tracking-[0.2em]',
            admin ? (failure ? 'text-rose-300/80' : 'text-[#E5A93C]/75') : 'text-emerald-300/65',
          )}
        >
          <Icon size={12} />
          {admin ? 'Administrator compliance alert' : 'Target user notice'}
        </span>
        {notice && (
          <span className="font-mono text-[8px] text-white/25">
            {formatUtc(notice.created_at)}
          </span>
        )}
      </div>

      <AnimatePresence mode="wait">
        {notice ? (
          <motion.div
            key={`${notice.created_at}-${notice.text}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            className="mt-5"
          >
            <p className={cn('text-[13px] font-medium leading-6', admin && failure ? 'text-rose-50' : 'text-white/80')}>
              {notice.text}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-white/[0.06] pt-3">
              <span className="font-mono text-[8px] uppercase tracking-[0.13em] text-white/25">
                {notice.target}
              </span>
              {typeof notice.revoked_at === 'string' && (
                <span className="font-mono text-[8px] text-white/35">
                  revoked {formatUtc(notice.revoked_at)}
                </span>
              )}
              <span className="ml-auto flex items-center gap-1.5 font-mono text-[8px] uppercase tracking-[0.12em] text-white/25">
                {admin ? <RadioTower size={9} /> : <BellRing size={9} />}
                {notice.severity}
              </span>
            </div>
          </motion.div>
        ) : (
          <div className="mt-5 space-y-2">
            <span className="block h-2 w-4/5 animate-pulse rounded bg-white/[0.045]" />
            <span className="block h-2 w-3/5 animate-pulse rounded bg-white/[0.035]" />
            <p className="pt-3 font-mono text-[8px] uppercase tracking-[0.14em] text-white/18">
              {experimentId ? `Awaiting experiment #${experimentId}` : 'No active experiment'}
            </p>
          </div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
