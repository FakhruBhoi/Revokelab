import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowDownLeft,
  ArrowUpRight,
  Cloud,
  KeyRound,
  LockKeyhole,
  RadioTower,
  RefreshCw,
  ShieldCheck,
  TerminalSquare,
  UserRound,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { Link } from 'react-router-dom'
import { ExposureRaceBar } from '../components/admin/ExposureRaceBar'
import { ChaosSwitchCard } from '../components/admin/ChaosSwitchCard'
import { ExperimentLauncher } from '../components/admin/ExperimentLauncher'
import { CleanMediaFrame } from '../components/CleanMediaFrame'
import { LiveWorkflowGraph } from '../components/simulator/LiveWorkflowGraph'
import { ZeroTrustGuard } from '../components/employee/ZeroTrustGuard'
import { EmptyState, InlineError, Spinner, StatusDot, VerdictStamp } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { useTelemetry } from '../context/TelemetryContext'
import {
  errorMessage,
  getEmployeeClient,
  getMembership,
  getProject,
  getProjectMessages,
  messageText,
  TEST_USERS,
  type MembershipRow,
  type ProjectMessageRow,
  type ProjectRow,
} from '../lib/supabase'
import { cn, formatClock, formatMs, formatUtc } from '../lib/utils'

function readNewRow(payload: unknown): Record<string, unknown> | null {
  if (!payload || typeof payload !== 'object') return null
  const record = payload as Record<string, unknown>
  return record.new && typeof record.new === 'object'
    ? (record.new as Record<string, unknown>)
    : null
}

export function SplitBrainSimulator() {
  const { role, isAdmin } = useAuth()
  const {
    activeExperimentId,
    state,
    verdict,
    canaryCode,
    notifications,
    packets,
    health,
  } = useTelemetry()
  const [project, setProject] = useState<ProjectRow | null>(null)
  const [messages, setMessages] = useState<ProjectMessageRow[]>([])
  const [membership, setMembership] = useState<MembershipRow | null>(null)
  const [sessionEmail, setSessionEmail] = useState<string | null>(null)
  const [sessionLoading, setSessionLoading] = useState(true)
  const [sessionError, setSessionError] = useState<string | null>(null)
  const [revokedAt, setRevokedAt] = useState<string | null>(null)
  const [restoring, setRestoring] = useState(false)
  const [restoreError, setRestoreError] = useState<string | null>(null)
  const [reconnectKey, setReconnectKey] = useState(0)
  const previousExperiment = useRef<number | null>(null)
  const manuallyRestored = useRef(false)

  useEffect(() => {
    let alive = true
    let channel: RealtimeChannel | null = null
    const emp = getEmployeeClient()

    async function boot() {
      setSessionLoading(true)
      setSessionError(null)
      try {
        if (!emp) {
          throw new Error(
            'Supabase is not configured. Add the project URL and anon key to RevokeLab/.env.',
          )
        }
        // Separate client: the Administrator session in the main client stays intact.
        await emp.auth.signOut({ scope: 'local' })
        const { data: authData, error: authError } = await emp.auth.signInWithPassword({
          email: TEST_USERS.alice.email,
          password: TEST_USERS.alice.password,
        })
        if (authError) throw new Error(authError.message)
        const session = authData.session
        if (!session) throw new Error('Supabase did not return a session for Alice.')
        if (!alive) return
        setSessionEmail(session.user.email ?? TEST_USERS.alice.email)
        const projectRow = await getProject(emp)
        if (!projectRow) throw new Error('No project row is visible to the target user.')
        if (!alive) return
        setProject(projectRow)
        const [membershipRow, initialMessages] = await Promise.all([
          getMembership(projectRow.id, session.user.id, emp),
          getProjectMessages(projectRow.id, 20, emp),
        ])
        if (!alive) return
        setMembership(membershipRow)
        setMessages(initialMessages)
        if (membershipRow?.status === 'revoked') {
          setRevokedAt(membershipRow.revoked_at || new Date().toISOString())
        }

        channel = emp
          .channel('project-control')
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'project_messages',
              filter: `project_id=eq.${projectRow.id}`,
            },
            (payload: unknown) => {
              const row = readNewRow(payload)
              if (!row || row.id === undefined) return
              setMessages((previous) => [row as unknown as ProjectMessageRow, ...previous].slice(0, 30))
            },
          )
          .on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'project_members',
              filter: `user_id=eq.${session.user.id}`,
            },
            (payload: unknown) => {
              const row = readNewRow(payload)
                      if (row?.status === 'revoked') {
                manuallyRestored.current = false
                setRevokedAt(String(row.revoked_at || new Date().toISOString()))
                setMembership((previous) =>
                  previous ? { ...previous, status: 'revoked', revoked_at: String(row.revoked_at || '') } : previous,
                )
              }
              if (row?.status === 'active') {
                setMembership((previous) => (previous ? { ...previous, status: 'active', revoked_at: null } : previous))
              }
            },
          )
          .on('broadcast', { event: 'access_revoked' }, (payload: unknown) => {
            const envelope = payload as { payload?: Record<string, unknown> }
            const data = envelope?.payload
            if (data?.revoked_at) setRevokedAt(String(data.revoked_at))
            else setRevokedAt(new Date().toISOString())
          })
          .subscribe()
      } catch (error) {
        if (alive) setSessionError(errorMessage(error))
      } finally {
        if (alive) setSessionLoading(false)
      }
    }

    void boot()

    return () => {
      alive = false
      if (channel && emp) void emp.removeChannel(channel)
    }
  }, [reconnectKey])

  useEffect(() => {
    if (activeExperimentId !== previousExperiment.current) {
      previousExperiment.current = activeExperimentId
      setRestoreError(null)
      manuallyRestored.current = false
      if (activeExperimentId !== null) {
        setRevokedAt(null)
      }
    }
  }, [activeExperimentId])

  useEffect(() => {
    if (!activeExperimentId || !sessionEmail || manuallyRestored.current) return
    const active = ['REVOCATION_DISPATCHED', 'CUTOFF_HOLD', 'CANARY_PROBE', 'VERDICT_COMPUTATION'].includes(state)
    if (active && !revokedAt) {
      setRevokedAt(new Date().toISOString())
    }

    const notice = notifications.filter((item) => item.type === 'user_notification').at(-1)
    if (notice && typeof notice.revoked_at === 'string') {
      setRevokedAt(notice.revoked_at)
    }

    const revokePacket = packets.find((packet) => packet.summary.includes('project_members.update'))
    if (revokePacket?.payload_preview) {
      try {
        const payload = JSON.parse(revokePacket.payload_preview) as { revoked_at?: string }
        if (payload.revoked_at) setRevokedAt(payload.revoked_at)
      } catch {
        // The preview can be truncated; the notification remains authoritative.
      }
    }
  }, [activeExperimentId, state, notifications, packets, revokedAt, sessionEmail])

  const leakVisible = verdict?.verdict === 'FAIL' && Boolean(canaryCode)
  const failed = verdict?.verdict === 'FAIL'
  const locked = Boolean(revokedAt)
  const latestMessage = messages[0]
  const displayMessages = leakVisible
    ? [
        {
          id: 'captured-canary',
          message_code: canaryCode,
          content: 'Post-revocation canary captured on the target socket.',
          created_at: new Date().toISOString(),
          leaked: true,
        },
        ...messages.slice(0, 4),
      ]
    : messages.slice(0, 5)

  const restoreAccess = async () => {
    setRestoring(true)
    setRestoreError(null)
    try {
      const emp = getEmployeeClient()
      if (!emp) throw new Error('Supabase is not configured.')
      await emp.auth.signOut({ scope: 'local' })
      const { data: authData, error: authError } = await emp.auth.signInWithPassword({
        email: TEST_USERS.alice.email,
        password: TEST_USERS.alice.password,
      })
      if (authError) throw new Error(authError.message)
      if (!authData.session) throw new Error('Supabase did not return a session.')
      const projectRow = project ?? (await getProject(emp))
      if (!projectRow) throw new Error('Could not load the project row.')
      const row = await getMembership(projectRow.id, authData.session.user.id, emp)
      setMembership(row)
      if (row?.status === 'revoked') {
        throw new Error(
          'The cloud still reports this membership as revoked. Wait for the controller cleanup window, then retry.',
        )
      }
      manuallyRestored.current = true
      setRevokedAt(null)
      setReconnectKey((value) => value + 1)
    } catch (error) {
      setRestoreError(errorMessage(error))
    } finally {
      setRestoring(false)
    }
  }

  return (
    <div className="mx-auto max-w-[1580px] px-4 pb-20 pt-8 sm:px-7 lg:px-10 lg:pt-10">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-5">
        <div>
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-[var(--text-secondary)]">
            Live demonstration / projector mode
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-x-5 gap-y-2">
            <h1 className="font-medium tracking-[-0.04em] text-[var(--text-primary)] sm:text-5xl" style={{ fontSize: 42, fontFamily: "'DM Sans', ui-sans-serif, system-ui, sans-serif" }}>
              Split-Brain
            </h1>
            <span
              className="mb-1 text-[var(--text-secondary)] sm:text-4xl"
              style={{ fontSize: 32, fontFamily: "'Cormorant Garamond', Georgia, serif", fontStyle: 'italic', letterSpacing: '-0.02em' }}
            >
              One cloud. Two realities.
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 rounded-full border border-white/[0.08] bg-black/20 px-3.5 py-2 font-mono text-[8px] uppercase tracking-[0.14em] text-white/35">
            <Cloud size={11} className={health?.cloud.connected ? 'text-emerald-300/60' : 'text-rose-300/60'} />
            {health?.cloud.connected ? `${Math.round(health.cloud.latency_ms)} ms cloud` : 'Cloud unreachable'}
          </div>
          <VerdictStamp
            verdict={verdict?.verdict ?? null}
            compact
            pendingLabel={activeExperimentId ? 'IN PROGRESS' : 'IDLE'}
          />
        </div>
      </div>

      <div className="mb-4">
        <LiveWorkflowGraph />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,45fr)_minmax(0,55fr)]">
        {/* Employee viewport */}
        <section className="panel relative flex min-h-[720px] flex-col overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
            <div className="flex items-center gap-3">
              <CleanMediaFrame
                src="/media/project_alpha_3d_badge.png"
                kind="image"
                alt="Project Alpha 3D badge"
                className="h-9 w-9 rounded-full border border-white/[0.08]"
                watermarkSafe={false}
                vignette={false}
                cornerMask={false}
                fallback={<div className="absolute inset-0 rounded-full bg-[radial-gradient(circle,#E5A93C55,transparent_70%)]" />}
              />
              <div>
                <p className="text-[11px] font-semibold text-white/75">{project?.name || 'Project Alpha'}</p>
                <p className="mt-1 font-mono text-[7px] uppercase tracking-[0.14em] text-emerald-300/50">
                  Employee cloud session · {sessionEmail || TEST_USERS.alice.email}
                </p>
              </div>
            </div>
            <span className="flex items-center gap-2 rounded-full border border-emerald-400/15 bg-emerald-400/[0.045] px-2.5 py-1.5 font-mono text-[8px] uppercase tracking-[0.12em] text-emerald-300/65">
              <RadioTower size={10} /> Realtime
            </span>
          </div>

          <div className="flex flex-1 flex-col p-3 sm:p-4">
            {sessionLoading ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3">
                <Spinner className="text-[#E5A93C]" />
                <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-white/30">Opening Alice cloud session</p>
              </div>
            ) : sessionError ? (
              <div className="flex min-h-[400px] flex-col items-center justify-center px-5">
                <InlineError message={sessionError} />
                <button type="button" onClick={() => setReconnectKey((value) => value + 1)} className="ghost-button mt-4">
                  <RefreshCw size={13} /> Retry session
                </button>
              </div>
            ) : (
              <ZeroTrustGuard
                revoked={locked}
                revokedAt={revokedAt}
                reason={
                  failed
                    ? 'The membership is revoked, but this cloud stream still delivered post-cutoff evidence.'
                    : 'The controller removed your membership. Protected project data and live stream controls are sealed.'
                }
                onRestore={() => void restoreAccess()}
                restoring={restoring}
                restoreError={restoreError}
                compact
                leakCode={leakVisible ? canaryCode : null}
              >
                <div className="flex min-h-[620px] flex-col px-2 pb-2">
                  <div className="mb-4 flex items-center justify-between gap-3 px-1">
                    <div>
                      <div className="flex items-center gap-2">
                        <ShieldCheck size={13} className="text-emerald-300/70" />
                        <span className="font-mono text-[8px] uppercase tracking-[0.18em] text-emerald-300/65">
                          ZeroTrustGuard active
                        </span>
                      </div>
                      <p className="mt-2 text-[11px] text-white/35">
                        Member status:{' '}
                        <span className={cn('font-mono', membership?.status === 'revoked' ? 'text-rose-300' : 'text-emerald-300/75')}>
                          {membership?.status || 'active'}
                        </span>
                      </p>
                    </div>
                    <span className="flex items-center gap-2 font-mono text-[7px] uppercase tracking-[0.13em] text-white/20">
                      <StatusDot live /> encrypted
                    </span>
                  </div>

                  <div className="relative mb-4 overflow-hidden rounded-2xl border border-[#E5A93C]/14 bg-[linear-gradient(135deg,rgba(229,169,60,0.07),rgba(255,255,255,0.012))] p-5">
                    <CleanMediaFrame
                      src="/media/project_alpha_3d_badge.png"
                      kind="image"
                      alt=""
                      className="pointer-events-none absolute -right-5 -top-5 h-28 w-28 rounded-full opacity-30"
                    />
                    <div className="relative">
                      <p className="font-mono text-[8px] uppercase tracking-[0.2em] text-[#E5A93C]/55">Protected project payload</p>
                      <div className="mt-3 flex items-center gap-2">
                        <LockKeyhole size={13} className="text-[#E5A93C]/65" />
                        <p className="font-mono text-sm tracking-[0.04em] text-[#E5A93C] sm:text-base">TOP-SECRET-KEY-9948-ALPHA</p>
                      </div>
                      <p className="mt-3 max-w-[280px] text-[10px] leading-5 text-white/35">
                        This row is visible only while the target JWT satisfies the project membership
                        policy. A revoked session loses it immediately.
                      </p>
                    </div>
                  </div>

                  <div className="mb-3 flex items-center justify-between px-1">
                    <span className="font-mono text-[8px] uppercase tracking-[0.18em] text-white/28">Live project stream</span>
                    <span className="font-mono text-[8px] text-white/20">{messages.length} payloads</span>
                  </div>

                  <div className="flex-1 space-y-2 overflow-hidden">
                    <AnimatePresence initial={false}>
                      {displayMessages.length === 0 ? (
                        <EmptyState
                          title="The stream is quiet"
                          description="Realtime messages appear here as the cloud delivers them. A post-revocation canary will be caught in this list."
                          icon={<RadioTower size={15} />}
                        />
                      ) : (
                        displayMessages.map((message, index) => {
                          const isLeak = Boolean((message as ProjectMessageRow & { leaked?: boolean }).leaked)
                          return (
                            <motion.div
                              key={`${message.id}-${index}`}
                              initial={{ opacity: 0, x: -8 }}
                              animate={{ opacity: 1, x: 0 }}
                              exit={{ opacity: 0 }}
                              transition={{ duration: 0.3 }}
                              className={cn(
                                'rounded-xl border px-3.5 py-3',
                                isLeak
                                  ? 'border-rose-400/25 bg-rose-400/[0.07] shadow-[0_0_22px_rgba(244,63,94,0.12)]'
                                  : 'border-white/[0.055] bg-white/[0.018]',
                              )}
                            >
                              <div className="flex items-start gap-2.5">
                                <span className={cn('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', isLeak ? 'animate-pulse bg-rose-400' : 'bg-emerald-400/60')} />
                                <div className="min-w-0 flex-1">
                                  <p className={cn('truncate font-mono text-[9px]', isLeak ? 'text-rose-200' : 'text-white/55')}>
                                    {isLeak ? message.message_code : messageText(message)}
                                  </p>
                                  <p className="mt-1 line-clamp-2 text-[9px] leading-4 text-white/25">
                                    {String(message.content || 'Project stream event')}
                                  </p>
                                </div>
                                <span className="shrink-0 font-mono text-[7px] text-white/20">
                                  {formatClock(message.created_at)}
                                  {isLeak ? ' · LEAK' : ''}
                                </span>
                              </div>
                            </motion.div>
                          )
                        })
                      )}
                    </AnimatePresence>
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-white/[0.055] px-1 pt-3">
                    <span className="flex items-center gap-2 font-mono text-[7px] uppercase tracking-[0.13em] text-white/22">
                      <UserRound size={10} /> {sessionEmail || TEST_USERS.alice.email}
                    </span>
                    <span className="font-mono text-[7px] text-white/20">
                      {latestMessage ? `latest ${formatClock(latestMessage.created_at)}` : 'listening'}
                    </span>
                  </div>
                </div>
              </ZeroTrustGuard>
            )}
          </div>
        </section>

        {/* Admin race console */}
        <section className="flex min-w-0 flex-col gap-3">
          <div className="grid gap-3 xl:grid-cols-2">
            <ChaosSwitchCard compact />
            <ExperimentLauncher compact />
          </div>

          <AnimatePresence>
            {failed && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="relative overflow-hidden rounded-xl border border-rose-400/30 bg-rose-500/[0.075] px-4 py-3 shadow-[0_0_30px_rgba(244,63,94,0.14)]"
              >
                <div className="flex items-start gap-3">
                  <span className="mt-1 h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-rose-400 shadow-[0_0_10px_rgba(244,63,94,0.9)]" />
                  <div className="min-w-0">
                    <p className="font-mono text-[8px] uppercase tracking-[0.18em] text-rose-200/80">
                      Post-cutoff canary escaped to the target
                    </p>
                    <p className="mt-1 break-all font-mono text-[10px] text-rose-100/90">
                      {canaryCode || 'CANARY captured on the revoked socket'}
                    </p>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <ExposureRaceBar />

          <section className="panel relative overflow-hidden p-5">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <TerminalSquare size={13} className="text-emerald-300/50" />
                <span className="font-mono text-[8px] uppercase tracking-[0.2em] text-white/35">Live X-Ray packets</span>
              </div>
              <Link to="/admin" className="flex items-center gap-1 font-mono text-[8px] uppercase tracking-[0.12em] text-[#E5A93C]/55 hover:text-[#E5A93C]">
                Full console <ArrowUpRight size={10} />
              </Link>
            </div>
            {packets.length === 0 ? (
              <p className="rounded-xl border border-dashed border-white/[0.07] px-4 py-5 text-center font-mono text-[8px] uppercase tracking-[0.13em] text-white/20">
                Packet capture begins when the run handshakes.
              </p>
            ) : (
              <div className="space-y-0">
                {packets.slice(0, 5).map((packet, index) => (
                  <div key={`${packet.created_at}-${index}`} className="flex items-center gap-2.5 border-b border-white/[0.045] py-2 last:border-0">
                    {packet.direction === 'OUTBOUND' ? (
                      <ArrowUpRight size={10} className="shrink-0 text-[#E5A93C]/65" />
                    ) : (
                      <ArrowDownLeft size={10} className="shrink-0 text-emerald-300/55" />
                    )}
                    <span className="min-w-0 flex-1 truncate font-mono text-[8px] text-white/45">{packet.summary}</span>
                    <span className="font-mono text-[7px] text-white/20">{formatMs(packet.latency_ms)}</span>
                    <span
                      className={cn(
                        'w-7 text-right font-mono text-[8px]',
                        packet.status_code && packet.status_code >= 400 ? 'text-rose-300/70' : 'text-emerald-300/60',
                      )}
                    >
                      {packet.status_code ?? '—'}
                    </span>
                  </div>
                ))}
              </div>
            )}
            <div className="mt-3 flex items-center justify-between font-mono text-[7px] uppercase tracking-[0.12em] text-white/18">
              <span className="flex items-center gap-1.5"><KeyRound size={9} /> Alice target · Bob control</span>
              <span>{activeExperimentId ? `EXP #${activeExperimentId}` : 'No active run'}</span>
            </div>
          </section>

          <div className="flex items-center justify-between px-1 font-mono text-[7px] uppercase tracking-[0.12em] text-white/18">
            <span>{locked ? `revoked ${formatUtc(revokedAt)}` : 'Target access active'}</span>
            <span>{state.replaceAll('_', ' ')}</span>
          </div>
        </section>
      </div>
    </div>
  )
}
