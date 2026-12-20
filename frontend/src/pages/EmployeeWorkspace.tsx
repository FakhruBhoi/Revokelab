import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Cloud,
  Eye,
  EyeOff,
  FileLock2,
  FileText,
  Fingerprint,
  KeyRound,
  LockKeyhole,
  LogOut,
  Mail,
  RadioTower,
  RefreshCw,
  Send,
  ShieldCheck,
  Terminal,
  UserRound,
  Users,
  Wifi,
  ClipboardCheck,
  Download,
  HelpCircle,
  Paperclip,
  Timer,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RealtimeChannel, Session } from '@supabase/supabase-js'
import { Link } from 'react-router-dom'
import { CleanMediaFrame } from '../components/CleanMediaFrame'
import { ZeroTrustGuard } from '../components/employee/ZeroTrustGuard'
import {
  CONFIDENTIAL_DOCS,
  DocumentViewer,
  type ClassifiedDoc,
} from '../components/employee/DocumentViewer'
import { EmptyState, InlineError, Spinner, StatusDot, VerdictStamp } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { useTelemetry } from '../context/TelemetryContext'
import { reportSecurityAttemptSafe } from '../lib/api'
import {
  errorMessage,
  getMembership,
  getProject,
  getProjectMessages,
  getEmployeeClient,
  supabaseConfigured,
  TEST_USERS,
  type MembershipRow,
  type ProjectMessageRow,
  type ProjectRow,
} from '../lib/supabase'
import { cn, formatClock, formatUtc } from '../lib/utils'

type UserKey = 'alice' | 'bob' | 'custom'
type DocAccess = 'idle' | 'checking' | 'granted' | 'denied'

interface ProbeResult {
  code: number
  label: string
  detail: string
  latency: number
  rows: number
  at: string
}

interface VaultResult {
  code: number
  label: string
  detail: string
  latency: number
  value?: string
}

function readNewRow(payload: unknown): Record<string, unknown> | null {
  if (!payload || typeof payload !== 'object') return null
  const record = payload as Record<string, unknown>
  return record.new && typeof record.new === 'object' ? (record.new as Record<string, unknown>) : null
}

const PEER_FILES: Record<string, { name: string; kind: string; size: string; body: string }> = {
  'Staging_Keys_v2.env': {
    name: 'Staging_Keys_v2.env',
    kind: 'ENV',
    size: '1.2 KB',
    body: 'STAGING_SUPABASE_URL=https://staging.revokelab.test\nSTAGING_ANON_KEY=stg_anon_••••••••\nROTATION_WINDOW=90d\nOWNER=alice@revokelab.test',
  },
  'API_Gateway_Schema.json': {
    name: 'API_Gateway_Schema.json',
    kind: 'JSON',
    size: '3.4 KB',
    body: '{\n  "service": "project-alpha-gateway",\n  "version": "2.1.0",\n  "routes": [\n    { "path": "/projects", "method": "GET", "rls": true },\n    { "path": "/project_messages", "method": "POST", "rls": true }\n  ]\n}',
  },
  'Release_Notes.pdf': {
    name: 'Release_Notes.pdf',
    kind: 'PDF',
    size: '480 KB',
    body: 'REVOKELAB — Project Alpha v2.1\n\n- Enforced strict RLS on project_messages INSERT.\n- Added post-revocation canary verification.\n- Realtime teardown verified under 1.5s cutoff.\n- Pending: key rotation for staging.',
  },
}
const PEER_FILE_NAMES = Object.keys(PEER_FILES)
const ESCALATION_CODES = ['EMP_QUERY', 'ADMIN_DIRECTIVE', 'ADMIN_REPLY']

function messageCode(message: ProjectMessageRow): string {
  return String(message.message_code || '')
}

function isEscalationMessage(message: ProjectMessageRow): boolean {
  return ESCALATION_CODES.includes(messageCode(message))
}

function sharedFileName(message: ProjectMessageRow): string | null {
  const code = messageCode(message)
  return code.startsWith('FILE:') ? code.slice(5) : null
}

function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  return [hours, minutes, seconds].map((value) => String(value).padStart(2, '0')).join(':')
}

function downloadPeerFile(file: { name: string; body: string }) {
  const blob = new Blob([file.body + '\n'], { type: 'text/plain' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = file.name
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

function isRlsError(error: unknown): boolean {
  if (!error) return false
  if (typeof error === 'string') return /row-level security|permission denied/i.test(error)
  if (typeof error !== 'object') return false
  const record = error as { code?: string; status?: number | string; message?: string }
  if (Number(record.status) === 403) return true
  if (record.code === '42501') return true
  return /row-level security|permission denied/i.test(`${record.code || ''} ${record.message || ''}`)
}

export function EmployeeWorkspace({
  compact = false,
  viewOnly = false,
}: {
  compact?: boolean
  viewOnly?: boolean
}) {
  const { session: authSession, role: authRole, isAdmin } = useAuth()
  const {
    activeExperimentId,
    state,
    verdict,
    notifications,
    packets,
    health,
    connectionState,
    frames,
  } = useTelemetry()
  const [selected, setSelected] = useState<UserKey>('alice')
  const [session, setSession] = useState<Session | null>(null)
  const [project, setProject] = useState<ProjectRow | null>(null)
  const [membership, setMembership] = useState<MembershipRow | null>(null)
  const [messages, setMessages] = useState<ProjectMessageRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [revokedAt, setRevokedAt] = useState<string | null>(null)
  const [restoring, setRestoring] = useState(false)
  const [restoreError, setRestoreError] = useState<string | null>(null)
  const [probe, setProbe] = useState<ProbeResult | null>(null)
  const [probing, setProbing] = useState(false)
  const [customOpen, setCustomOpen] = useState(false)
  const [customEmail, setCustomEmail] = useState('')
  const [customPassword, setCustomPassword] = useState('')
  const [realtimeState, setRealtimeState] = useState<'connecting' | 'subscribed' | 'offline'>('connecting')
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [toast, setToast] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [activeDoc, setActiveDoc] = useState<ClassifiedDoc | null>(null)
  const [docAccess, setDocAccess] = useState<DocAccess>('idle')
  const [docCheckedAt, setDocCheckedAt] = useState<string | null>(null)
  const [docLatency, setDocLatency] = useState<number | null>(null)
  const [vault, setVault] = useState<Record<string, VaultResult>>({})
  const [vaultBusy, setVaultBusy] = useState<string | null>(null)
  const [secretRevealed, setSecretRevealed] = useState(false)
  const [secretValue, setSecretValue] = useState('TOP-SECRET-KEY-9948-ALPHA')
  const [escalationDraft, setEscalationDraft] = useState('')
  const [escalationSending, setEscalationSending] = useState(false)
  const [openFile, setOpenFile] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [tasks, setTasks] = useState<Array<{ id: string; label: string; done: boolean }>>([
    { id: 't1', label: 'Verify strict RLS on project_members', done: true },
    { id: 't2', label: 'Confirm Realtime teardown under 1.5s cutoff', done: false },
    { id: 't3', label: 'Rotate staging keys before release', done: false },
    { id: 't4', label: 'Publish post-revocation canary verdict', done: false },
  ])
  const lastStatusFrame = useRef<string | null>(null)
  const previousExperiment = useRef<number | null>(null)
  const manuallyRestored = useRef(false)
  const hydratedSessionId = useRef<string | null>(null)
  const emp = getEmployeeClient()
  const credentialsRef = useRef<{ email: string; password: string }>({
    email: TEST_USERS.alice.email,
    password: TEST_USERS.alice.password,
  })

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 4200)
    return () => window.clearTimeout(timer)
  }, [toast])

  const loadIdentity = useCallback(
    async (
      email: string,
      password: string,
      key: UserKey,
      existingSession?: Session,
    ): Promise<boolean> => {
      setLoading(true)
      setError(null)
      setRestoreError(null)
      manuallyRestored.current = false
      setProbe(null)
      credentialsRef.current = { email, password }
      try {
        if (!emp) {
          throw new Error(
            'Supabase is not configured. Add SUPABASE_URL and SUPABASE_ANON_KEY to RevokeLab/.env.',
          )
        }
        let nextSession = existingSession
        if (!nextSession) {
          // The workspace has its own client, so the Administrator session stays intact.
          await emp.auth.signOut({ scope: 'local' })
          const { data, error: authError } = await emp.auth.signInWithPassword({ email, password })
          if (authError) throw new Error(authError.message)
          if (!data.session) throw new Error('Supabase did not return a session.')
          nextSession = data.session
        }
        const projectRow = await getProject()
        if (!projectRow) throw new Error('The authenticated user cannot see a project row.')
        const [membershipRow, initialMessages] = await Promise.all([
          getMembership(projectRow.id, nextSession.user.id),
          getProjectMessages(projectRow.id, 30),
        ])
        setSession(nextSession)
        setProject(projectRow)
        setMembership(membershipRow)
        setMessages(initialMessages)
        setSelected(key)
        setRevokedAt(membershipRow?.status === 'revoked' ? membershipRow.revoked_at || new Date().toISOString() : null)
        return membershipRow?.status !== 'revoked'
      } catch (identityError) {
        setSession(null)
        setError(errorMessage(identityError))
        return false
      } finally {
        setLoading(false)
      }
    },
    [],
  )

  useEffect(() => {
    if (authRole === 'employee' && authSession) {
      if (hydratedSessionId.current === authSession.user.id) return
      hydratedSessionId.current = authSession.user.id
      const email = authSession.user.email || ''
      const key: UserKey =
        email === TEST_USERS.alice.email
          ? 'alice'
          : email === TEST_USERS.bob.email
            ? 'bob'
            : 'custom'
      void loadIdentity(email, '', key, authSession)
      return
    }
    if (authRole === 'admin' || authRole === 'guest') {
      if (hydratedSessionId.current === 'admin-demo') return
      hydratedSessionId.current = 'admin-demo'
      void loadIdentity(TEST_USERS.alice.email, TEST_USERS.alice.password, 'alice')
    }
  }, [authRole, authSession, loadIdentity])

  useEffect(() => {
    if (!emp || !session || !project) return
    const db = emp
    setRealtimeState('connecting')
    const channel: RealtimeChannel = db
      .channel('project-control')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'project_messages',
          filter: `project_id=eq.${project.id}`,
        },
        (payload: unknown) => {
          const row = readNewRow(payload)
          if (!row || row.id === undefined) return
          setMessages((previous) => [row as unknown as ProjectMessageRow, ...previous].slice(0, 40))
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
          if (!row) return
          if (row.status === 'revoked') {
            manuallyRestored.current = false
            setRevokedAt(String(row.revoked_at || new Date().toISOString()))
            setMembership((previous) =>
              previous
                ? { ...previous, status: 'revoked', revoked_at: String(row.revoked_at || '') }
                : previous,
            )
          }
          if (row.status === 'active') {
            setMembership((previous) => (previous ? { ...previous, status: 'active', revoked_at: null } : previous))
          }
        },
      )
      .on('broadcast', { event: 'access_revoked' }, (payload: unknown) => {
        const envelope = payload as { payload?: Record<string, unknown> }
        setRevokedAt(String(envelope?.payload?.revoked_at || new Date().toISOString()))
      })
      .subscribe((status: string) => {
        if (status === 'SUBSCRIBED') setRealtimeState('subscribed')
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          setRealtimeState('offline')
        }
      })

    return () => {
      void db.removeChannel(channel)
    }
  }, [session, project])

  useEffect(() => {
    if (activeExperimentId !== previousExperiment.current) {
      previousExperiment.current = activeExperimentId
      manuallyRestored.current = false
      if (activeExperimentId !== null) setRevokedAt(null)
      setRestoreError(null)
    }
  }, [activeExperimentId])

  useEffect(() => {
    if (!session || !activeExperimentId || manuallyRestored.current) return
    if (session.user.email !== TEST_USERS.alice.email) return
    const active = ['REVOCATION_DISPATCHED', 'CUTOFF_HOLD', 'CANARY_PROBE', 'VERDICT_COMPUTATION'].includes(state)
    if (active && !revokedAt) setRevokedAt(new Date().toISOString())

    const notice = notifications.filter((item) => item.type === 'user_notification').at(-1)
    if (notice && typeof notice.revoked_at === 'string') setRevokedAt(notice.revoked_at)

    const revokePacket = packets.find((packet) => packet.summary.includes('project_members.update'))
    if (revokePacket?.payload_preview) {
      try {
        const payload = JSON.parse(revokePacket.payload_preview) as { revoked_at?: string }
        if (payload.revoked_at) setRevokedAt(payload.revoked_at)
      } catch {
        // Truncated preview: notification data is authoritative.
      }
    }
  }, [activeExperimentId, state, notifications, packets, revokedAt, session])

  // Controller membership events lock and unlock Alice's UI immediately.
  useEffect(() => {
    if (!session) return
    const email = (session.user.email || '').toLowerCase()
    let next: Record<string, unknown> | null = null
    let stamp: string | null = null
    for (let index = frames.length - 1; index >= 0; index -= 1) {
      const frame = frames[index]
      if (frame.event_type !== 'state_transition') continue
      if (frame.state !== 'MEMBER_STATUS' && frame.state !== 'SCHEDULED_REVOCATION_FIRED') continue
      const data = (frame.data || {}) as Record<string, unknown>
      if (String(data.user_email || data.email || '').toLowerCase() !== email) continue
      next = data
      stamp = `${frame.timestamp}|${frame.state}|${String(data.status || '')}`
      break
    }
    if (!next || !stamp || lastStatusFrame.current === stamp) return
    lastStatusFrame.current = stamp
    if (next.status === 'revoked') {
      manuallyRestored.current = false
      const at = String(next.revoked_at || new Date().toISOString())
      setRevokedAt(at)
      setMembership((previous) => (previous ? { ...previous, status: 'revoked', revoked_at: at } : previous))
    } else if (next.status === 'active') {
      manuallyRestored.current = true
      setRevokedAt(null)
      setRestoreError(null)
      setMembership((previous) => (previous ? { ...previous, status: 'active', revoked_at: null } : previous))
    }
  }, [frames, session])

  const schedule = useMemo(() => {
    for (let index = frames.length - 1; index >= 0; index -= 1) {
      const frame = frames[index]
      if (frame.event_type !== 'scheduled_revocation_tick') continue
      const data = (frame.data || {}) as Record<string, unknown>
      if (data.cancelled || frame.state === 'SCHEDULED_REVOCATION_CANCELLED') return null
      if (typeof data.deadline === 'string') {
        return {
          deadline: data.deadline,
          email: String(data.user_email || '').toLowerCase(),
        }
      }
    }
    return null
  }, [frames])

  useEffect(() => {
    if (!schedule) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [schedule])

  const probeRest = async () => {
    if (!emp || !session || !project) return
    setProbing(true)
    const started = performance.now()
    try {
      const { data, error: probeError } = await emp
        .from('projects')
        .select('*')
        .eq('id', project.id)
        .limit(1)
      const latency = Number((performance.now() - started).toFixed(2))
      const at = new Date().toISOString()
      if (probeError) {
        const rawStatus = Number((probeError as { status?: number | string }).status)
        const text = `${probeError.code || ''} ${probeError.message || ''}`.toLowerCase()
        const code = Number.isFinite(rawStatus) && rawStatus >= 400
          ? rawStatus
          : /jwt|banned|unauthorized/.test(text)
            ? 401
            : 403
        setProbe({
          code,
          label: `${code} ${code === 401 ? 'Unauthorized' : 'Forbidden'}`,
          detail: probeError.message || 'The cloud rejected the probe.',
          latency,
          rows: 0,
          at,
        })
      } else if ((data?.length ?? 0) > 0) {
        setProbe({
          code: 200,
          label: '200 OK',
          detail: 'The project row is visible to this JWT. Access is active.',
          latency,
          rows: data?.length ?? 0,
          at,
        })
      } else {
        setProbe({
          code: 403,
          label: '403 Forbidden',
          detail: 'RLS returned zero rows. The controller treats this as a blocked read.',
          latency,
          rows: 0,
          at,
        })
      }
    } catch (probeFailure) {
      setProbe({
        code: 503,
        label: 'Probe failed',
        detail: errorMessage(probeFailure),
        latency: Number((performance.now() - started).toFixed(2)),
        rows: 0,
        at: new Date().toISOString(),
      })
    } finally {
      setProbing(false)
    }
  }

  const openDocument = async (doc: ClassifiedDoc) => {
    if (revokedAt) return
    setActiveDoc(doc)
    setDocAccess('checking')
    setDocCheckedAt(null)
    setDocLatency(null)
    if (!emp || !project) {
      setDocAccess('denied')
      return
    }
    const started = performance.now()
    try {
      const { data, error: docError } = await emp
        .from('projects')
        .select('id')
        .eq('id', project.id)
        .limit(1)
      const latency = Number((performance.now() - started).toFixed(2))
      setDocLatency(latency)
      setDocCheckedAt(new Date().toISOString())
      setDocAccess(!docError && (data?.length ?? 0) > 0 ? 'granted' : 'denied')
    } catch {
      setDocLatency(Number((performance.now() - started).toFixed(2)))
      setDocCheckedAt(new Date().toISOString())
      setDocAccess('denied')
    }
  }

  const sendMessage = async () => {
    if (!emp || !session || !project || revokedAt) return
    const content = draft.trim()
    if (!content) return
    setSending(true)
    try {
      const { error: writeError } = await emp.from('project_messages').insert({
        project_id: project.id,
        sender_id: session.user.id,
        message_code: `MSG-${Date.now()}`,
        content,
      })
      if (writeError) {
        if (isRlsError(writeError)) {
          reportSecurityAttemptSafe({
            user_email: session.user.email || 'alice@revokelab.test',
            endpoint: '/workspace/chat',
            status_code: 403,
            actor_type: 'EMPLOYEE',
          })
          setToast({ tone: 'error', text: '403 Forbidden — Write Blocked by RLS' })
        } else {
          setToast({ tone: 'error', text: `Write failed: ${writeError.message}` })
        }
      } else {
        setDraft('')
        setToast({ tone: 'ok', text: '201 Created — update broadcast to the project stream' })
      }
    } catch (writeFailure) {
      const rls = isRlsError(writeFailure)
      if (rls) {
        reportSecurityAttemptSafe({
          user_email: session.user.email || 'alice@revokelab.test',
          endpoint: '/workspace/chat',
          status_code: 403,
          actor_type: 'EMPLOYEE',
        })
      }
      setToast({
        tone: 'error',
        text: rls ? '403 Forbidden — Write Blocked by RLS' : `Write failed: ${errorMessage(writeFailure)}`,
      })
    } finally {
      setSending(false)
    }
  }

  const shareFile = async (fileName: string) => {
    if (!emp || !session || !project || revokedAt) return
    const file = PEER_FILES[fileName]
    if (!file) return
    setSending(true)
    try {
      const { error: writeError } = await emp.from('project_messages').insert({
        project_id: project.id,
        sender_id: session.user.id,
        message_code: `FILE:${file.name}`,
        content: `${file.kind} · ${file.size} · shared resource from ${session.user.email || 'employee'}`,
      })
      if (writeError) {
        if (isRlsError(writeError)) {
          reportSecurityAttemptSafe({
            user_email: session.user.email || 'alice@revokelab.test',
            endpoint: '/workspace/files',
            status_code: 403,
            actor_type: 'EMPLOYEE',
          })
          setToast({ tone: 'error', text: '403 Forbidden — Write Blocked by RLS' })
        } else {
          setToast({ tone: 'error', text: `Share failed: ${writeError.message}` })
        }
      } else {
        setToast({ tone: 'ok', text: `201 Created — ${file.name} shared in Project Alpha Channel` })
      }
    } catch (writeFailure) {
      const rls = isRlsError(writeFailure)
      if (rls) {
        reportSecurityAttemptSafe({
          user_email: session.user.email || 'alice@revokelab.test',
          endpoint: '/workspace/files',
          status_code: 403,
          actor_type: 'EMPLOYEE',
        })
      }
      setToast({
        tone: 'error',
        text: rls
          ? '403 Forbidden — Write Blocked by RLS'
          : `Share failed: ${errorMessage(writeFailure)}`,
      })
    } finally {
      setSending(false)
    }
  }

  const sendEscalation = async () => {
    if (!emp || !session || !project || revokedAt) return
    const content = escalationDraft.trim()
    if (!content) return
    setEscalationSending(true)
    try {
      const { error: writeError } = await emp.from('project_messages').insert({
        project_id: project.id,
        sender_id: session.user.id,
        message_code: 'EMP_QUERY',
        content: `[EMP_QUERY] ${content}`,
      })
      if (writeError) {
        if (isRlsError(writeError)) {
          reportSecurityAttemptSafe({
            user_email: session.user.email || 'alice@revokelab.test',
            endpoint: '/workspace/escalation',
            status_code: 403,
            actor_type: 'EMPLOYEE',
          })
          setToast({ tone: 'error', text: '403 Forbidden — Write Blocked by RLS' })
        } else {
          setToast({ tone: 'error', text: `Escalation failed: ${writeError.message}` })
        }
      } else {
        setEscalationDraft('')
        setToast({ tone: 'ok', text: '201 Created — question sent to Admin Escalation Desk' })
      }
    } catch (writeFailure) {
      const rls = isRlsError(writeFailure)
      if (rls) {
        reportSecurityAttemptSafe({
          user_email: session.user.email || 'alice@revokelab.test',
          endpoint: '/workspace/escalation',
          status_code: 403,
          actor_type: 'EMPLOYEE',
        })
      }
      setToast({
        tone: 'error',
        text: rls
          ? '403 Forbidden — Write Blocked by RLS'
          : `Escalation failed: ${errorMessage(writeFailure)}`,
      })
    } finally {
      setEscalationSending(false)
    }
  }

  const runVault = async (kind: 'secret' | 'metadata' | 'session') => {
    if (!emp || !session || !project || revokedAt) return
    setVaultBusy(kind)
    const started = performance.now()
    const latency = () => Number((performance.now() - started).toFixed(2))
    const record = (result: Omit<VaultResult, 'latency'>) =>
      setVault((previous) => ({ ...previous, [kind]: { ...result, latency: latency() } }))
    try {
      if (kind === 'secret') {
        const { data, error: secretError } = await emp
          .from('projects')
          .select('secret_payload')
          .eq('id', project.id)
          .limit(1)
        if (secretError || !data?.length) {
          setSecretRevealed(false)
          record({ code: 403, label: '403 Forbidden', detail: secretError?.message || 'The secret is hidden by RLS.' })
        } else if (secretRevealed) {
          setSecretRevealed(false)
          record({ code: 200, label: '200 OK', detail: 'The secret is hidden again in this view.' })
        } else {
          const row = data[0] as { secret_payload?: string | null }
          const value = String(row.secret_payload ?? 'TOP-SECRET-KEY-9948-ALPHA')
          setSecretValue(value)
          setSecretRevealed(true)
          record({ code: 200, label: '200 OK', detail: 'The vault row is visible to this JWT.', value })
        }
      } else if (kind === 'metadata') {
        const { data, error: metaError } = await emp
          .from('projects')
          .select('id,name')
          .eq('id', project.id)
          .limit(1)
        if (metaError || !data?.length) {
          record({ code: 403, label: '403 Forbidden', detail: metaError?.message || 'RLS returned zero rows.' })
        } else {
          record({
            code: 200,
            label: '200 OK',
            detail: `GET /projects → ${data.length} row · ${String(data[0].name || 'Project Alpha')}`,
          })
        }
      } else {
        const { data, error: sessionError } = await emp.auth.getUser()
        if (sessionError || !data.user) {
          record({
            code: 401,
            label: '401 Unauthorized',
            detail: sessionError?.message || 'No active JWT on this client.',
          })
        } else {
          record({ code: 200, label: '200 OK', detail: `Session verified for ${data.user.email}` })
        }
      }
    } catch (vaultError) {
      record({ code: 403, label: '403 Forbidden', detail: errorMessage(vaultError) })
    } finally {
      setVaultBusy(null)
    }
  }

  const restoreAccess = async () => {
    setRestoring(true)
    setRestoreError(null)
    try {
      const canReuseSession =
        Boolean(authSession) && authSession?.user.email === credentialsRef.current.email
      const restored = await loadIdentity(
        credentialsRef.current.email,
        credentialsRef.current.password,
        selected,
        canReuseSession ? authSession ?? undefined : undefined,
      )
      if (!restored) {
        setRestoreError(
          'The cloud still reports this membership as revoked. Wait for the controller cleanup window, then retry.',
        )
      } else {
        manuallyRestored.current = true
      }
    } finally {
      setRestoring(false)
    }
  }

  const displayUser = session?.user.email || 'Not signed in'
  const isAlice = displayUser === TEST_USERS.alice.email
  const persona = isAlice ? 'Alice — Target Subject' : selected === 'bob' ? 'Bob — Control User' : 'Custom identity'
  const revoked = Boolean(revokedAt)
  const chatMessages = messages.filter((message) => !isEscalationMessage(message))
  const escalationMessages = messages.filter(isEscalationMessage).slice().reverse()
  const scheduledRemaining = schedule
    ? Math.max(0, new Date(schedule.deadline).getTime() - now)
    : 0
  const scheduleApplies = Boolean(
    schedule && schedule.email === (displayUser || '').toLowerCase(),
  )
  const openFileData = openFile ? PEER_FILES[openFile] : undefined

  return (
    <div
      className={cn(
        compact
          ? 'px-3 pb-6 pt-3'
          : 'mx-auto max-w-[1520px] px-4 pb-20 pt-8 sm:px-7 lg:px-10 lg:pt-10',
        viewOnly && 'pointer-events-none select-none',
      )}
    >
      <div className={cn('flex flex-wrap items-end justify-between gap-4', compact ? 'mb-3' : 'mb-6')}>
        <div>
          {viewOnly && (
            <span className="mb-2 flex w-fit items-center gap-1.5 rounded-full border border-rose-400/40 bg-rose-500/10 px-3 py-1.5 font-mono text-[8px] font-semibold uppercase tracking-[0.12em] text-rose-200">
              VIEW-ONLY OBSERVER MODE — Admin Cannot Act as Employee
            </span>
          )}
          {isAdmin && !compact && (
            <Link
              to="/dashboard"
              className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-[#E5A93C]/30 bg-[#E5A93C]/10 px-3 py-1.5 font-mono text-[8px] uppercase tracking-[0.14em] text-[#E5A93C] transition-colors hover:bg-[#E5A93C]/20"
            >
              <ArrowLeft size={11} /> Back to Admin Dashboard
            </Link>
          )}
          <p className="font-mono text-[8px] uppercase tracking-[0.26em] text-[#E5A93C]/60">
            Employee surface / real auth session
          </p>
          <div className="mt-2 flex flex-wrap items-end gap-x-4 gap-y-1">
            <h1 className={cn('font-display font-bold tracking-[-0.055em] text-white', compact ? 'text-2xl' : 'text-4xl sm:text-5xl')}>
              Workspace
            </h1>
            {!compact && (
              <span className="editorial-script mb-1 text-3xl text-[#E5A93C]/85 sm:text-4xl">Inside the cloud.</span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {schedule && (
            <span
              className={cn(
                'flex items-center gap-2 rounded-full border px-3 py-2 font-mono text-[8px] uppercase tracking-[0.14em]',
                scheduleApplies
                  ? 'border-amber-500/40 bg-amber-500/10 text-[#E5A93C]'
                  : 'border-white/[0.08] bg-black/20 text-white/35',
              )}
            >
              <Timer size={11} /> Revocation in {formatCountdown(scheduledRemaining)}
            </span>
          )}
          <span className="flex items-center gap-2 rounded-full border border-white/[0.08] bg-black/20 px-3 py-2 font-mono text-[8px] uppercase tracking-[0.14em] text-white/35">
            <Cloud size={11} className={health?.cloud.connected ? 'text-emerald-300/65' : 'text-rose-300/65'} />
            {health?.cloud.connected ? `${Math.round(health.cloud.latency_ms)} ms` : 'cloud offline'}
          </span>
          <VerdictStamp
            verdict={verdict?.verdict ?? null}
            compact
            pendingLabel={activeExperimentId ? 'IN PROGRESS' : 'IDLE'}
          />
        </div>
      </div>

      {!supabaseConfigured && (
        <div className="mb-4">
          <InlineError message="Supabase environment values are missing. The direct Auth and Realtime connections cannot start." />
        </div>
      )}

      <div className={cn('mb-4 flex flex-wrap items-center gap-2', compact && 'mb-3')}>
        <Strip icon={Fingerprint} label="JWT" value={session ? 'ACTIVE' : 'NONE'} live={Boolean(session)} />
        <Strip
          icon={Wifi}
          label="Realtime"
          value={realtimeState === 'subscribed' ? 'SUBSCRIBED' : realtimeState === 'connecting' ? 'CONNECTING' : 'TERMINATED'}
          live={realtimeState === 'subscribed'}
        />
        <Strip icon={UserRound} label="Persona" value={persona} live={!revoked} />
        <Strip
          icon={ShieldCheck}
          label="Membership"
          value={revoked ? 'REVOKED' : membership?.status || 'ACTIVE'}
          live={!revoked}
        />
      </div>

      <ZeroTrustGuard
        revoked={revoked}
        revokedAt={revokedAt}
        reason={
          verdict?.verdict === 'FAIL'
            ? 'The cloud entry point was revoked for the membership, but the Realtime stream still delivered post-cutoff evidence.'
            : 'Your JWT is still in the browser, but the project row and stream controls are now hidden behind RLS.'
        }
        onRestore={() => void restoreAccess()}
        restoring={restoring}
        restoreError={restoreError}
        compact={compact}
      >
        <div className={cn('grid gap-3', compact ? 'grid-cols-1' : 'lg:grid-cols-[1.35fr_0.65fr] lg:gap-4')}>
          <section className="panel overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-4 py-3 sm:px-5">
              <div className="flex items-center gap-2.5">
                <CleanMediaFrame
                  src="/media/project_alpha_3d_badge.png"
                  kind="image"
                  alt="Project Alpha badge"
                  className="h-9 w-9 shrink-0 rounded-full border border-white/[0.08]"
                  watermarkSafe={false}
                  vignette={false}
                  cornerMask={false}
                  fallback={<div className="h-full w-full rounded-full bg-[radial-gradient(circle,#E5A93C55,transparent_70%)]" />}
                />
                <div className="min-w-0">
                  <p className="truncate text-[12px] font-semibold text-white/80">
                    {project?.name || 'Project Alpha — Zero Trust Core'}
                  </p>
                  <p className="mt-0.5 truncate font-mono text-[7px] uppercase tracking-[0.14em] text-white/28">
                    {displayUser} · protected workspace
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    'flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 font-mono text-[7px] uppercase tracking-[0.12em]',
                    isAlice
                      ? 'border-[#E5A93C]/20 bg-[#E5A93C]/[0.055] text-[#E5A93C]/75'
                      : 'border-emerald-400/20 bg-emerald-400/[0.045] text-emerald-300/65',
                  )}
                >
                  <UserRound size={10} /> {persona}
                </span>
                <span className="hidden sm:flex">
                  <StatusDot live={realtimeState === 'subscribed'} label={realtimeState} />
                </span>
              </div>
            </div>

            <div className="p-3 sm:p-4">
              {loading ? (
                <div className="flex min-h-[420px] flex-col items-center justify-center gap-3">
                  <Spinner className="text-[#E5A93C]" />
                  <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-white/30">Authenticating against Supabase</p>
                </div>
              ) : error ? (
                <div className="flex min-h-[320px] flex-col items-center justify-center px-4">
                  <InlineError message={error} />
                  <button
                    type="button"
                    onClick={() => void loadIdentity(TEST_USERS.alice.email, TEST_USERS.alice.password, 'alice')}
                    className="ghost-button mt-4"
                  >
                    <RefreshCw size={13} /> Retry Alice session
                  </button>
                </div>
              ) : (
                <div className={cn('flex flex-col gap-3', compact && 'gap-2.5')}>
                  <div className="relative overflow-hidden rounded-2xl border border-[#E5A93C]/14 bg-[linear-gradient(135deg,rgba(229,169,60,0.08),rgba(255,255,255,0.01))] p-4 sm:p-5">
                    <p className="font-mono text-[7px] uppercase tracking-[0.2em] text-[#E5A93C]/55">Protected project payload</p>
                    <div className="mt-2.5 flex items-center gap-2.5">
                      <LockKeyhole size={15} className="shrink-0 text-[#E5A93C]/70" />
                      <p className="truncate font-mono text-sm tracking-[0.04em] text-[#E5A93C] sm:text-base">
                        {secretRevealed ? secretValue : '••••••••••••••••••••'}
                      </p>
                    </div>
                    <div className="mt-3 grid grid-cols-3 gap-2 border-t border-white/[0.06] pt-3">
                      <Stat label="Project ID" value={String(project?.id || '—').slice(0, 12)} />
                      <Stat label="Member role" value={membership?.role || 'member'} />
                      <Stat label="Guard" value="RLS + Realtime" />
                    </div>
                  </div>

                  <div className="rounded-2xl border border-white/[0.07] bg-black/15 p-3.5 sm:p-4">
                    <div className="flex items-center justify-between">
                      <p className="flex items-center gap-2 font-mono text-[7px] uppercase tracking-[0.18em] text-emerald-300/60">
                        <FileLock2 size={11} /> Confidential project documents
                      </p>
                      <span className="font-mono text-[7px] uppercase tracking-[0.1em] text-white/20">3 files</span>
                    </div>
                    <div className="mt-3 space-y-2">
                      {CONFIDENTIAL_DOCS.map((doc) => (
                        <div
                          key={doc.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.055] bg-white/[0.018] px-3 py-2.5"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <FileText size={13} className="shrink-0 text-[#E5A93C]/60" />
                            <div className="min-w-0">
                              <p className="truncate font-mono text-[9px] text-white/60">{doc.name}</p>
                              <p className="mt-0.5 truncate font-mono text-[7px] uppercase tracking-[0.1em] text-white/22">
                                {doc.pages.length} pages · {doc.size}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={revoked}
                            onClick={() => void openDocument(doc)}
                            className="flex items-center gap-1.5 rounded-lg border border-[#E5A93C]/20 bg-[#E5A93C]/[0.055] px-2.5 py-1.5 font-mono text-[7px] uppercase tracking-[0.1em] text-[#E5A93C]/85 transition-colors hover:bg-[#E5A93C]/15 disabled:opacity-40"
                          >
                            Preview Document <ArrowRight size={9} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-white/[0.07] bg-black/15 p-3.5 sm:p-4">
                    <div className="flex items-center justify-between">
                      <p className="flex items-center gap-2 font-mono text-[7px] uppercase tracking-[0.18em] text-emerald-300/60">
                        <Send size={11} /> Live project dispatch
                      </p>
                      <span className="font-mono text-[7px] text-white/20">{messages.length} retained</span>
                    </div>
                    <form
                      onSubmit={(event) => {
                        event.preventDefault()
                        void sendMessage()
                      }}
                      className="mt-3 flex flex-col gap-2 sm:flex-row"
                    >
                      <input
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        disabled={revoked || sending}
                        placeholder="Write a project update for the live stream…"
                        className="min-w-0 flex-1 rounded-xl border border-white/[0.08] bg-black/25 px-3 py-2.5 text-[11px] text-white/70 outline-none placeholder:text-white/20 focus:border-[#E5A93C]/35 disabled:opacity-40"
                      />
                      <button
                        type="submit"
                        disabled={revoked || sending || !draft.trim()}
                        className="gold-button !px-4 !py-2.5 !text-[9px] uppercase tracking-[0.12em]"
                      >
                        {sending ? <Spinner /> : <Send size={11} />} Broadcast Update
                      </button>
                    </form>
                    <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-white/[0.055] pt-3">
                      <span className="flex items-center gap-1 font-mono text-[7px] uppercase tracking-[0.14em] text-white/25">
                        <Paperclip size={10} /> Peer resource sharing
                      </span>
                      {PEER_FILE_NAMES.map((name) => (
                        <button
                          key={name}
                          type="button"
                          disabled={revoked || sending}
                          onClick={() => void shareFile(name)}
                          className="rounded-full border border-emerald-400/25 bg-emerald-400/[0.05] px-2.5 py-1 font-mono text-[7px] uppercase tracking-[0.08em] text-emerald-300/80 transition-colors hover:bg-emerald-400/10 disabled:opacity-40"
                        >
                          Share {name}
                        </button>
                      ))}
                    </div>
                    <p className="mt-2 font-mono text-[7px] uppercase tracking-[0.1em] text-white/18">
                      project_messages · INSERT · live Realtime stream
                    </p>
                  </div>

                  {chatMessages.length === 0 ? (
                    <EmptyState
                      title="No project messages yet"
                      description="Realtime INSERT events appear here. The controller's canary will join the stream after revocation."
                      icon={<RadioTower size={15} />}
                    />
                  ) : (
                    <div className="space-y-2">
                      {chatMessages.slice(0, compact ? 4 : 6).map((message) => {
                        const fileName = sharedFileName(message)
                        const file = fileName ? PEER_FILES[fileName] : undefined
                        return (
                          <motion.div
                            key={message.id}
                            initial={{ opacity: 0, y: 5 }}
                            animate={{ opacity: 1, y: 0 }}
                            className="flex items-start gap-3 rounded-xl border border-white/[0.055] bg-white/[0.018] px-3 py-2.5"
                          >
                            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400/55" />
                            <div className="min-w-0 flex-1">
                              {file ? (
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-2">
                                    <Paperclip size={12} className="shrink-0 text-[#E5A93C]/70" />
                                    <div className="min-w-0">
                                      <p className="truncate font-mono text-[9px] text-white/65">{file.name}</p>
                                      <p className="mt-0.5 font-mono text-[7px] uppercase tracking-[0.1em] text-white/25">
                                        {file.kind} · {file.size} · shared resource
                                      </p>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={revoked}
                                      onClick={() => setOpenFile(file.name)}
                                      className="rounded-lg border border-[#E5A93C]/25 bg-[#E5A93C]/[0.06] px-2.5 py-1 font-mono text-[7px] uppercase tracking-[0.1em] text-[#E5A93C]/85 hover:bg-[#E5A93C]/15 disabled:opacity-40"
                                    >
                                      Inspect
                                    </button>
                                    <button
                                      type="button"
                                      disabled={revoked}
                                      onClick={() => downloadPeerFile(file)}
                                      aria-label={`Download ${file.name}`}
                                      className="flex h-6 w-6 items-center justify-center rounded-lg border border-white/[0.1] text-white/45 hover:text-white/80 disabled:opacity-40"
                                    >
                                      <Download size={10} />
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <p className="truncate font-mono text-[9px] text-white/60">
                                    {message.message_code || 'UPDATE'}
                                    {message.sender_id && message.sender_id === session?.user.id ? ' · you' : ' · peer'}
                                  </p>
                                  <p className="mt-0.5 line-clamp-2 text-[10px] leading-4 text-white/28">
                                    {String(message.content || 'Project update')}
                                  </p>
                                </>
                              )}
                            </div>
                            <span className="shrink-0 font-mono text-[7px] text-white/18">{formatClock(message.created_at)}</span>
                          </motion.div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          <div className="flex flex-col gap-3 lg:gap-4">
            {!compact && (
              <section className="panel p-4 sm:p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-mono text-[7px] uppercase tracking-[0.2em] text-emerald-300/55">Identity selector</p>
                    <h2 className="mt-1.5 font-display text-lg font-bold tracking-[-0.03em] text-white">Session</h2>
                  </div>
                  <Users size={15} className="text-white/25" />
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2">
                  {(['alice', 'bob'] as const).map((key) => {
                    const user = TEST_USERS[key]
                    const active = selected === key
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={loading}
                        onClick={() => void loadIdentity(user.email, user.password, key)}
                        className={cn(
                          'rounded-xl border p-2.5 text-left transition-colors',
                          active
                            ? 'border-[#E5A93C]/25 bg-[#E5A93C]/[0.065]'
                            : 'border-white/[0.07] bg-white/[0.018] hover:border-white/15',
                        )}
                      >
                        <span className="flex items-center justify-between">
                          <span
                            className={cn(
                              'flex h-6 w-6 items-center justify-center rounded-full border font-mono text-[9px]',
                              active ? 'border-[#E5A93C]/30 text-[#E5A93C]' : 'border-white/10 text-white/35',
                            )}
                          >
                            {key === 'alice' ? 'A' : 'B'}
                          </span>
                          {active && <Check size={11} className="text-[#E5A93C]" />}
                        </span>
                        <span className="mt-2 block text-[10px] font-medium capitalize text-white/65">{key}</span>
                        <span className="mt-0.5 block font-mono text-[7px] uppercase tracking-[0.1em] text-white/22">
                          {key === 'alice' ? 'Target' : 'Control'}
                        </span>
                      </button>
                    )
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => setCustomOpen((value) => !value)}
                  className="mt-3 flex w-full items-center justify-between border-t border-white/[0.055] pt-3 text-[10px] text-white/35 hover:text-white/55"
                >
                  Log in a different identity
                  <ChevronDown size={13} className={cn('transition-transform', customOpen && 'rotate-180')} />
                </button>

                <AnimatePresence>
                  {customOpen && (
                    <motion.form
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      onSubmit={(event) => {
                        event.preventDefault()
                        void loadIdentity(customEmail, customPassword, 'custom')
                      }}
                      className="overflow-hidden"
                    >
                      <div className="mt-3 space-y-2">
                        <label className="input-shell">
                          <Mail size={12} />
                          <input
                            type="email"
                            required
                            value={customEmail}
                            onChange={(event) => setCustomEmail(event.target.value)}
                            placeholder="user@revokelab.test"
                            className="min-w-0 flex-1 bg-transparent text-[11px] text-white/70 outline-none placeholder:text-white/20"
                          />
                        </label>
                        <label className="input-shell">
                          <KeyRound size={12} />
                          <input
                            type="password"
                            required
                            value={customPassword}
                            onChange={(event) => setCustomPassword(event.target.value)}
                            placeholder="Password"
                            className="min-w-0 flex-1 bg-transparent text-[11px] text-white/70 outline-none placeholder:text-white/20"
                          />
                        </label>
                        <button type="submit" className="ghost-button w-full justify-center !py-2">
                          Sign in via Supabase <ArrowRight size={12} />
                        </button>
                      </div>
                    </motion.form>
                  )}
                </AnimatePresence>

                {session && (
                  <div className="mt-3 space-y-2 border-t border-white/[0.055] pt-3">
                    <DetailRow icon={Mail} label="Auth email" value={session.user.email || '—'} />
                    <DetailRow
                      icon={Fingerprint}
                      label="User ID"
                      value={`${session.user.id.slice(0, 8)}…${session.user.id.slice(-4)}`}
                    />
                    <DetailRow icon={RadioTower} label="Realtime" value={realtimeState} />
                  </div>
                )}
              </section>
            )}

            <section className="panel p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-mono text-[7px] uppercase tracking-[0.2em] text-emerald-300/55">Secret vault / REST probes</p>
                  <h2 className="mt-1.5 font-display text-lg font-bold tracking-[-0.03em] text-white">Vault Actions</h2>
                </div>
                <Terminal size={15} className="text-white/25" />
              </div>

              <div className="mt-3 space-y-2">
                <VaultButton
                  icon={secretRevealed ? EyeOff : Eye}
                  label={secretRevealed ? 'Hide Production API Secret' : 'Reveal Production API Secret'}
                  busy={vaultBusy === 'secret'}
                  result={vault.secret}
                  disabled={revoked}
                  onClick={() => void runVault('secret')}
                />
                <VaultButton
                  icon={Cloud}
                  label="Fetch Protected Project Metadata (GET /projects)"
                  busy={vaultBusy === 'metadata'}
                  result={vault.metadata}
                  disabled={revoked}
                  onClick={() => void runVault('metadata')}
                />
                <VaultButton
                  icon={ShieldCheck}
                  label="Verify Active Session"
                  busy={vaultBusy === 'session'}
                  result={vault.session}
                  disabled={revoked}
                  onClick={() => void runVault('session')}
                />
              </div>

              {probe && (
                <div className="mt-3 rounded-xl border border-white/[0.06] bg-black/15 px-3 py-2 font-mono text-[7px] uppercase tracking-[0.1em] text-white/25">
                  last probe · {probe.label} · {probe.latency.toFixed(0)} ms · {probe.rows} rows · {formatUtc(probe.at, false)}
                </div>
              )}

              <button
                type="button"
                onClick={() => void probeRest()}
                disabled={probing || !session || loading || revoked}
                className="ghost-button mt-3 w-full justify-between !py-2.5"
              >
                <span className="flex items-center gap-2">
                  {probing ? <Spinner /> : <Cloud size={13} />}
                  {probing ? 'Probing PostgREST' : 'Test REST Access Now'}
                </span>
                <span className="font-mono text-[8px] text-white/40">
                  {probe ? probe.label : 'idle'}
                </span>
              </button>
            </section>

            <section className="panel p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-mono text-[7px] uppercase tracking-[0.2em] text-emerald-300/55">Admin ↔ Employee live thread</p>
                  <h2 className="mt-1.5 font-display text-lg font-bold tracking-[-0.03em] text-white">Admin Escalation Desk</h2>
                </div>
                <HelpCircle size={15} className="text-white/25" />
              </div>

              <div className="mt-3 max-h-[190px] space-y-1.5 overflow-y-auto" data-lenis-prevent>
                {escalationMessages.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-white/[0.08] px-3 py-3 text-[10px] leading-4 text-white/30">
                    No escalation messages yet. Ask the Administrator a question or request an access extension.
                  </p>
                ) : (
                  escalationMessages.slice(-8).map((message) => {
                    const fromAdmin = messageCode(message) !== 'EMP_QUERY'
                    return (
                      <div
                        key={message.id}
                        className={cn(
                          'rounded-xl border px-3 py-2',
                          fromAdmin
                            ? 'border-[#E5A93C]/20 bg-[#E5A93C]/[0.05]'
                            : 'border-emerald-400/15 bg-emerald-400/[0.04]',
                        )}
                      >
                        <p className="flex items-center justify-between gap-2 font-mono text-[7px] uppercase tracking-[0.12em] text-white/30">
                          <span>{fromAdmin ? 'Administrator' : 'Employee'}</span>
                          <span>{formatClock(message.created_at)}</span>
                        </p>
                        <p className="mt-1 text-[10px] leading-4 text-white/55">
                          {String(message.content || '').replace('[EMP_QUERY] ', '')}
                        </p>
                      </div>
                    )
                  })
                )}
              </div>

              {!viewOnly && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault()
                    void sendEscalation()
                  }}
                  className="mt-3 flex flex-col gap-2"
                >
                  <textarea
                    value={escalationDraft}
                    onChange={(event) => setEscalationDraft(event.target.value)}
                    disabled={revoked || escalationSending}
                    rows={2}
                    placeholder="Ask Admin a question or request an access extension…"
                    className="w-full resize-none rounded-xl border border-white/[0.08] bg-black/25 px-3 py-2 text-[11px] text-white/70 outline-none placeholder:text-white/20 focus:border-[#E5A93C]/35 disabled:opacity-40"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {['Requesting 30-min extension for deployment audit', 'Confirm staging key rotation status'].map((question) => (
                      <button
                        key={question}
                        type="button"
                        disabled={revoked || escalationSending}
                        onClick={() => setEscalationDraft(question)}
                        className="rounded-full border border-white/10 px-2 py-1 font-mono text-[7px] text-white/40 hover:text-white/70 disabled:opacity-40"
                      >
                        {question.slice(0, 34)}…
                      </button>
                    ))}
                  </div>
                  <button
                    type="submit"
                    disabled={revoked || escalationSending || !escalationDraft.trim()}
                    className="gold-button w-full justify-center !py-2 !text-[9px] uppercase tracking-[0.1em]"
                  >
                    {escalationSending ? <Spinner /> : <Send size={11} />} Send to Admin
                  </button>
                </form>
              )}
            </section>

            <section className="panel p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-mono text-[7px] uppercase tracking-[0.2em] text-emerald-300/55">Sprint task checklist</p>
                  <h2 className="mt-1.5 font-display text-lg font-bold tracking-[-0.03em] text-white">Release Tasks</h2>
                </div>
                <span className="flex items-center gap-1.5 font-mono text-[8px] text-white/35">
                  <ClipboardCheck size={12} />
                  {tasks.filter((task) => task.done).length}/{tasks.length}
                </span>
              </div>
              <div className="mt-3 space-y-1.5">
                {tasks.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    disabled={revoked}
                    onClick={() =>
                      setTasks((previous) =>
                        previous.map((item) =>
                          item.id === task.id ? { ...item, done: !item.done } : item,
                        ),
                      )
                    }
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors disabled:opacity-45',
                      task.done
                        ? 'border-emerald-400/20 bg-emerald-400/[0.05]'
                        : 'border-white/[0.07] bg-white/[0.018] hover:border-white/15',
                    )}
                  >
                    <span
                      className={cn(
                        'flex h-4 w-4 shrink-0 items-center justify-center rounded border',
                        task.done
                          ? 'border-emerald-400/40 bg-emerald-400/15 text-emerald-300'
                          : 'border-white/15 text-transparent',
                      )}
                    >
                      <Check size={10} />
                    </span>
                    <span
                      className={cn(
                        'text-[10px] leading-4',
                        task.done ? 'text-white/35 line-through' : 'text-white/60',
                      )}
                    >
                      {task.label}
                    </span>
                  </button>
                ))}
              </div>
            </section>

            <section className="panel p-4">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[7px] uppercase tracking-[0.18em] text-white/28">Guard telemetry</span>
                <span className={cn('h-1.5 w-1.5 rounded-full', revoked ? 'bg-rose-400' : 'bg-emerald-400/60')} />
              </div>
              <div className="mt-2.5 space-y-2">
                <DetailRow
                  icon={ShieldCheck}
                  label="Cloud mode"
                  value={String(health?.cloud.enforcement_mode || '—').replaceAll('_', ' ')}
                />
                <DetailRow icon={RadioTower} label="Socket" value={connectionState} />
                <DetailRow
                  icon={LogOut}
                  label="Revoked at"
                  value={revokedAt ? formatUtc(revokedAt) : 'not revoked'}
                  danger={revoked}
                />
              </div>
            </section>
          </div>
        </div>
      </ZeroTrustGuard>

      <DocumentViewer
        doc={activeDoc}
        access={docAccess}
        revoked={revoked}
        checkedAt={docCheckedAt}
        latency={docLatency}
        onClose={() => {
          setActiveDoc(null)
          setDocAccess('idle')
        }}
        onRecheck={() => {
          if (activeDoc) void openDocument(activeDoc)
        }}
      />

      <AnimatePresence>
        {openFileData && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setOpenFile(null)}
            className="obsidian-surface fixed inset-0 z-[125] flex items-start justify-center overflow-y-auto bg-black/70 p-3 backdrop-blur-md sm:items-center sm:p-6"
            data-lenis-prevent
          >
            <motion.div
              initial={{ opacity: 0, y: 12, scale: 0.99 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.99 }}
              onClick={(event) => event.stopPropagation()}
              className="relative my-auto w-full max-w-2xl overflow-hidden rounded-2xl border border-[#E5A93C]/25 bg-[#070d0b] p-4 shadow-[0_40px_120px_rgba(0,0,0,0.7)] sm:p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Paperclip size={14} className="shrink-0 text-[#E5A93C]" />
                  <div className="min-w-0">
                    <p className="truncate font-mono text-[11px] text-white/80">{openFileData.name}</p>
                    <p className="mt-0.5 font-mono text-[7px] uppercase tracking-[0.14em] text-white/30">
                      Shared resource · {openFileData.kind} · {openFileData.size}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => downloadPeerFile(openFileData)}
                    className="ghost-button !px-3 !py-1.5 !text-[8px] uppercase tracking-[0.1em]"
                  >
                    <Download size={11} /> Download
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpenFile(null)}
                    aria-label="Close shared file"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 text-white/45 hover:text-white/80"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
              <pre data-lenis-prevent className="mt-4 max-h-[50vh] overflow-auto rounded-xl border border-white/[0.07] bg-black/40 p-4 font-mono text-[10px] leading-5 text-white/70">
                {openFileData.body}
              </pre>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            className={cn(
              'fixed bottom-5 left-1/2 z-[130] w-[min(92vw,420px)] -translate-x-1/2 rounded-xl border px-4 py-3 font-mono text-[9px] uppercase tracking-[0.12em] shadow-2xl backdrop-blur-xl',
              toast.tone === 'error'
                ? 'border-rose-400/35 bg-rose-500/15 text-rose-200'
                : 'border-emerald-400/30 bg-emerald-500/12 text-emerald-200',
            )}
          >
            {toast.text}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function Strip({
  icon: Icon,
  label,
  value,
  live,
}: {
  icon: typeof Mail
  label: string
  value: string
  live: boolean
}) {
  return (
    <span className="flex items-center gap-2 rounded-full border border-white/[0.07] bg-black/20 px-2.5 py-1.5 font-mono text-[7px] uppercase tracking-[0.12em] text-white/35">
      <Icon size={10} className={live ? 'text-emerald-300/70' : 'text-rose-300/70'} />
      {label}
      <span className={live ? 'text-white/60' : 'text-rose-300/80'}>{value}</span>
    </span>
  )
}

function VaultButton({
  icon: Icon,
  label,
  busy,
  result,
  disabled,
  onClick,
}: {
  icon: typeof Mail
  label: string
  busy: boolean
  result?: VaultResult
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <div>
      <button
        type="button"
        onClick={onClick}
        disabled={disabled || busy}
        className="flex w-full items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.018] px-3 py-2.5 text-left transition-colors hover:border-[#E5A93C]/25 disabled:opacity-45"
      >
        <span className="flex min-w-0 items-center gap-2">
          {busy ? <Spinner /> : <Icon size={12} className="shrink-0 text-[#E5A93C]/60" />}
          <span className="truncate text-[10px] text-white/60">{label}</span>
        </span>
        {result && (
          <span
            className={cn(
              'shrink-0 rounded-full border px-2 py-0.5 font-mono text-[7px] uppercase tracking-[0.1em]',
              result.code === 200
                ? 'border-emerald-400/30 bg-emerald-400/[0.08] text-emerald-300'
                : 'border-rose-400/30 bg-rose-400/[0.08] text-rose-300',
            )}
          >
            {result.label}
          </span>
        )}
      </button>
      {result && (
        <p className="mt-1 flex items-center justify-between gap-2 px-1 font-mono text-[7px] text-white/25">
          <span className="truncate">{result.detail}</span>
          <span className="shrink-0 text-[#E5A93C]/70">{result.latency.toFixed(0)} ms</span>
        </p>
      )}
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="font-mono text-[7px] uppercase tracking-[0.14em] text-white/22">{label}</p>
      <p className="mt-1 truncate font-mono text-[9px] capitalize text-white/50">{value}</p>
    </div>
  )
}

function DetailRow({
  icon: Icon,
  label,
  value,
  danger = false,
}: {
  icon: typeof Mail
  label: string
  value: string
  danger?: boolean
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="flex items-center gap-2 text-[9px] text-white/28">
        <Icon size={10} /> {label}
      </span>
      <span
        className={cn(
          'max-w-[58%] truncate font-mono text-[8px] capitalize',
          danger ? 'text-rose-300/75' : 'text-white/45',
        )}
      >
        {value}
      </span>
    </div>
  )
}
