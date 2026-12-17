import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowRight,
  CheckCircle2,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Mail,
  ShieldCheck,
  UserRound,
  Users,
} from 'lucide-react'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  useAuth,
  type AuthIdentity,
} from '../context/AuthContext'
import { TEST_USERS } from '../lib/supabase'
import { cn } from '../lib/utils'

type PortalVariant = 'section' | 'modal'
type EmployeeKey = 'alice' | 'bob' | 'custom'

interface LoginPortalSectionProps {
  variant?: PortalVariant
  onComplete?: () => void
}

interface LoginTransitionState {
  role: 'admin' | 'employee'
  label: string
  sublabel: string
  accent: string
}

export function LoginPortalSection({
  variant = 'section',
  onComplete,
}: LoginPortalSectionProps) {
  const { signInAdmin, signInEmployee } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const fieldId = useId()
  const compact = variant === 'modal'

  useEffect(() => {
    if (variant !== 'section' || location.hash !== '#access-portal') return
    const timer = window.setTimeout(() => {
      document.getElementById('access-portal')?.scrollIntoView({ block: 'start' })
    }, 160)
    return () => window.clearTimeout(timer)
  }, [variant, location.hash])

  const [adminEmail, setAdminEmail] = useState('')
  const [adminPassword, setAdminPassword] = useState('')
  const [adminBusy, setAdminBusy] = useState(false)
  const [adminError, setAdminError] = useState<string | null>(null)

  const [employeeKey, setEmployeeKey] = useState<EmployeeKey>('alice')
  const [employeeEmail, setEmployeeEmail] = useState<string>(TEST_USERS.alice.email)
  const [employeePassword, setEmployeePassword] = useState<string>(TEST_USERS.alice.password)
  const [employeeBusy, setEmployeeBusy] = useState(false)
  const [employeeError, setEmployeeError] = useState<string | null>(null)

  const [loginTransition, setLoginTransition] = useState<LoginTransitionState | null>(null)

  const chooseEmployee = (key: 'alice' | 'bob') => {
    setEmployeeKey(key)
    setEmployeeEmail(TEST_USERS[key].email)
    setEmployeePassword(TEST_USERS[key].password)
    setEmployeeError(null)
  }

  const triggerMorphAndRedirect = (
    transition: LoginTransitionState,
    destination: '/dashboard' | '/workspace',
  ) => {
    setLoginTransition(transition)
    window.setTimeout(() => {
      onComplete?.()
      navigate(destination)
    }, 780)
  }

  const submitAdmin = async (event: FormEvent) => {
    event.preventDefault()
    setAdminBusy(true)
    setAdminError(null)
    try {
      await signInAdmin(adminEmail, adminPassword)
      triggerMorphAndRedirect(
        {
          role: 'admin',
          label: 'Administrator Clearance Verified',
          sublabel: 'Morphing into Control Center…',
          accent: '#6366F1',
        },
        '/dashboard',
      )
    } catch (error) {
      setAdminError(error instanceof Error ? error.message : 'Admin sign-in failed.')
      setAdminBusy(false)
    }
  }

  const submitEmployee = async (event: FormEvent) => {
    event.preventDefault()
    setEmployeeBusy(true)
    setEmployeeError(null)
    try {
      const identity: AuthIdentity = await signInEmployee(employeeEmail, employeePassword)
      let who: 'alice' | 'bob' | 'custom' = 'custom'
      if (identity.email === TEST_USERS.alice.email) {
        who = 'alice'
      } else if (identity.email === TEST_USERS.bob.email) {
        who = 'bob'
      }
      sessionStorage.setItem('revokelab:workspace-identity', who)

      triggerMorphAndRedirect(
        {
          role: 'employee',
          label:
            who === 'alice'
              ? 'Target Session Authenticated (Alice)'
              : who === 'bob'
                ? 'Control Session Authenticated (Bob)'
                : 'Employee Session Authenticated',
          sublabel: 'Entering Employee Cloud Workspace…',
          accent: who === 'bob' ? '#10B981' : '#F59E0B',
        },
        '/workspace',
      )
    } catch (error) {
      setEmployeeError(
        error instanceof Error ? error.message : 'The Supabase sign-in failed.',
      )
      setEmployeeBusy(false)
    }
  }

  const panelClass =
    'relative overflow-hidden rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 p-[22px] text-[var(--text-primary)] shadow-none backdrop-blur-md'

  const inputClass =
    'w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/90 px-3 py-2.5 text-[13px] text-[var(--text-primary)] outline-none transition-colors placeholder:text-[var(--text-secondary)] focus:border-[#6366F1]/70'

  const eyebrowClass =
    'font-mono text-[11px] font-medium uppercase leading-none tracking-[0.14em] text-[var(--text-secondary)]'

  const submitClass =
    'inline-flex h-11 w-full items-center justify-center gap-2 rounded-[6px] px-4 font-mono text-[11px] font-medium uppercase tracking-[0.12em] transition-all'

  return (
    <section
      id={compact ? undefined : 'access-portal'}
      className={cn(compact ? '' : 'scroll-mt-24')}
    >
      {/* Morphing Login Success Overlay */}
      <AnimatePresence>
        {loginTransition && (
          <motion.div
            key="login-morph"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="fixed inset-0 z-[100] flex items-center justify-center bg-[var(--bg-canvas)]/85 backdrop-blur-xl"
          >
            <motion.div
              initial={{ scale: 0.72, borderRadius: '48px', opacity: 0 }}
              animate={{ scale: 1, borderRadius: '24px', opacity: 1 }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="relative flex w-[min(92vw,440px)] flex-col items-center overflow-hidden border bg-[var(--bg-surface)] px-8 py-10 text-center shadow-2xl"
              style={{ borderColor: `${loginTransition.accent}55` }}
            >
              <motion.div
                initial={{ scale: 0.4, opacity: 0.9 }}
                animate={{ scale: 2.6, opacity: 0 }}
                transition={{ duration: 0.85, ease: 'easeOut' }}
                className="pointer-events-none absolute h-36 w-36 rounded-full"
                style={{ background: `radial-gradient(circle, ${loginTransition.accent}55, transparent 70%)` }}
              />

              <motion.div
                initial={{ scale: 0.6, rotate: -18 }}
                animate={{ scale: 1, rotate: 0 }}
                transition={{ type: 'spring', stiffness: 260, damping: 18 }}
                className="relative flex h-16 w-16 items-center justify-center rounded-2xl border"
                style={{
                  borderColor: `${loginTransition.accent}66`,
                  backgroundColor: `${loginTransition.accent}18`,
                  color: loginTransition.accent,
                }}
              >
                {loginTransition.role === 'admin' ? (
                  <ShieldCheck size={28} />
                ) : (
                  <CheckCircle2 size={28} />
                )}
              </motion.div>

              <p
                className="mt-6 font-mono text-[10px] font-medium uppercase tracking-[0.18em]"
                style={{ color: loginTransition.accent }}
              >
                TRUST BOUNDARY VERIFIED
              </p>
              <h3 className="mt-2 text-[20px] font-medium tracking-[-0.02em] text-[var(--text-primary)]">
                {loginTransition.label}
              </h3>
              <p className="mt-1.5 font-mono text-[11px] text-[var(--text-secondary)]">
                {loginTransition.sublabel}
              </p>

              <div className="mt-6 h-1 w-40 overflow-hidden rounded-full bg-[var(--border-subtle)]">
                <motion.div
                  initial={{ x: '-100%' }}
                  animate={{ x: '0%' }}
                  transition={{ duration: 0.72, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full w-full rounded-full"
                  style={{ backgroundColor: loginTransition.accent }}
                />
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex flex-col gap-[18px]">
        {!compact && (
          <div className="grid grid-cols-1 gap-x-[18px] gap-y-3 md:grid-cols-12">
            <p className="font-mono text-[11px] font-medium uppercase leading-none tracking-[0.16em] text-[var(--text-primary)] md:col-span-3">
              04 / ROLE ACCESS
            </p>
            <h2
              className="font-medium text-[var(--text-primary)] md:col-span-9"
              style={{
                fontFamily: "'DM Sans', ui-sans-serif, system-ui, sans-serif",
                fontSize: 'clamp(1.7rem, 3vw, 2.4rem)',
                lineHeight: 1.05,
                letterSpacing: '-0.03em',
              }}
            >
              Choose a destination. Each panel signs into a different trust boundary.
            </h2>
          </div>
        )}

        <div className="grid gap-[18px] md:grid-cols-2">
          {/* Left: Administrator Control Center (Indigo / Violet Accent) */}
          <form
            onSubmit={(event) => void submitAdmin(event)}
            className={cn(panelClass, 'border-[#6366F1]/25 hover:border-[#6366F1]/45 transition-colors')}
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-20 -right-20 h-44 w-44 rounded-full bg-[#6366F1]/12 blur-3xl"
            />
            <div className="relative flex items-start justify-between gap-4">
              <span className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-[#6366F1]/40 bg-[#6366F1]/12 text-[#818CF8]">
                <ShieldCheck size={18} />
              </span>
              <span className="rounded-full border border-[#6366F1]/35 bg-[#6366F1]/10 px-2.5 py-1 font-mono text-[10px] font-medium uppercase leading-none tracking-[0.12em] text-[#818CF8]">
                Control Plane · Auth
              </span>
            </div>
            <p className={cn(eyebrowClass, 'mt-5')}>Administrator Control Center</p>
            <h3
              className="mt-2 font-medium text-[var(--text-primary)]"
              style={{
                fontFamily: "'DM Sans', ui-sans-serif, system-ui, sans-serif",
                fontSize: compact ? 24 : 30,
                lineHeight: 1.05,
                letterSpacing: '-0.03em',
              }}
            >
              Admin Control Center
            </h3>
            <p className="mt-2 text-[13px] leading-5 text-[var(--text-secondary)]">
              Drive revocation, timers, chaos modes and evidence from one command surface.
            </p>

            <button
              type="button"
              onClick={() => {
                setAdminEmail(ADMIN_EMAIL)
                setAdminPassword(ADMIN_PASSWORD)
                setAdminError(null)
              }}
              className="mt-5 flex w-full items-center justify-between gap-3 rounded-[10px] border border-[#6366F1]/25 bg-[var(--bg-canvas)]/80 px-3 py-2.5 text-left transition-colors hover:border-[#6366F1]/60"
            >
              <span className="flex min-w-0 items-center gap-2 font-mono text-[11px] leading-4 tracking-[0.04em] text-[var(--text-primary)]">
                <LockKeyhole size={12} className="shrink-0 text-[#818CF8]" />
                <span className="truncate">
                  {ADMIN_EMAIL} / {ADMIN_PASSWORD}
                </span>
              </span>
              <span className="shrink-0 rounded-full bg-[#6366F1]/15 px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[#818CF8]">
                Quick-fill
              </span>
            </button>

            <div className="mt-3 space-y-2">
              <label htmlFor={`${fieldId}-admin-email`} className="sr-only">
                Administrator email
              </label>
              <div className="flex items-center gap-2">
                <Mail size={13} className="shrink-0 text-[var(--text-secondary)]" />
                <input
                  id={`${fieldId}-admin-email`}
                  type="email"
                  required
                  autoComplete="username"
                  value={adminEmail}
                  onChange={(event) => setAdminEmail(event.target.value)}
                  placeholder="admin@revokelab.test"
                  className={inputClass}
                />
              </div>
              <div className="flex items-center gap-2">
                <KeyRound size={13} className="shrink-0 text-[var(--text-secondary)]" />
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={adminPassword}
                  onChange={(event) => setAdminPassword(event.target.value)}
                  placeholder="Password"
                  aria-label="Administrator password"
                  className={inputClass}
                />
              </div>
            </div>

            {adminError && (
              <p className="mt-3 rounded-[8px] border border-[#EF4444]/50 bg-[#EF4444]/10 px-3 py-2 text-[12px] leading-4 text-[#EF4444]">
                {adminError}
              </p>
            )}

            <button
              type="submit"
              disabled={adminBusy}
              className={cn(
                submitClass,
                'mt-4 bg-[#6366F1] text-white shadow-[0_6px_24px_rgba(99,102,241,0.28)] hover:bg-[#4F46E5]',
              )}
            >
              {adminBusy ? <LoaderCircle size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
              {adminBusy ? 'Opening control plane' : 'Enter Admin Dashboard'}
              <ArrowRight size={14} />
            </button>
          </form>

          {/* Right: Employee Cloud Workspace (Emerald / Amber-Rose Trust Accent) */}
          <form
            onSubmit={(event) => void submitEmployee(event)}
            className={cn(panelClass, 'border-[#10B981]/25 hover:border-[#10B981]/45 transition-colors')}
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-20 -right-20 h-44 w-44 rounded-full bg-[#10B981]/12 blur-3xl"
            />
            <div className="relative flex items-start justify-between gap-4">
              <span className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-[#10B981]/40 bg-[#10B981]/12 text-[#10B981]">
                <Users size={18} />
              </span>
              <span className="rounded-full border border-[#10B981]/35 bg-[#10B981]/10 px-2.5 py-1 font-mono text-[10px] font-medium uppercase leading-none tracking-[0.12em] text-[#10B981]">
                Data Plane · Auth
              </span>
            </div>
            <p className={cn(eyebrowClass, 'mt-5')}>Employee Cloud Workspace</p>
            <h3
              className="mt-2 font-medium text-[var(--text-primary)]"
              style={{
                fontFamily: "'DM Sans', ui-sans-serif, system-ui, sans-serif",
                fontSize: compact ? 24 : 30,
                lineHeight: 1.05,
                letterSpacing: '-0.03em',
              }}
            >
              Employee Cloud Workspace
            </h3>
            <p className="mt-2 text-[13px] leading-5 text-[var(--text-secondary)]">
              Sign in as Alice (target) or Bob (control). Choose a quick-select identity below.
            </p>

            <div className="mt-5 grid grid-cols-2 gap-2">
              {(['alice', 'bob'] as const).map((key) => {
                const active = employeeKey === key
                const isAlice = key === 'alice'
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={employeeBusy}
                    onClick={() => chooseEmployee(key)}
                    className={cn(
                      'rounded-[10px] border p-3 text-left transition-all',
                      active
                        ? isAlice
                          ? 'border-[#F59E0B]/70 bg-[#F59E0B]/[0.08]'
                          : 'border-[#10B981]/70 bg-[#10B981]/[0.08]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 hover:border-[var(--text-secondary)]',
                    )}
                  >
                    <span className="flex items-center justify-between">
                      <span
                        className={cn(
                          'flex h-6 w-6 items-center justify-center rounded-[6px] border font-mono text-[11px] font-medium',
                          active
                            ? isAlice
                              ? 'border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#F59E0B]'
                              : 'border-[#10B981]/50 bg-[#10B981]/15 text-[#10B981]'
                            : 'border-[var(--border-subtle)] text-[var(--text-primary)]',
                        )}
                      >
                        {isAlice ? 'A' : 'B'}
                      </span>
                      <span
                        className={cn(
                          'font-mono text-[10px] font-medium uppercase leading-none tracking-[0.12em]',
                          active
                            ? isAlice
                              ? 'text-[#F59E0B]'
                              : 'text-[#10B981]'
                            : 'text-[var(--text-secondary)]',
                        )}
                      >
                        {isAlice ? 'Target' : 'Control'}
                      </span>
                    </span>
                    <span className="mt-2.5 block text-[13px] font-medium capitalize text-[var(--text-primary)]">
                      {key}
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-[10px] text-[var(--text-secondary)]">
                      {TEST_USERS[key].email}
                    </span>
                  </button>
                )
              })}
            </div>

            <div className="mt-3 flex items-center gap-2 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-3 py-2 font-mono text-[11px] leading-4 tracking-[0.04em] text-[var(--text-secondary)]">
              <KeyRound size={12} className="shrink-0 text-[#10B981]" />
              Shared password: {TEST_USERS.alice.password}
            </div>

            <div className="mt-3 space-y-2">
              <div className="flex items-center gap-2">
                <Mail size={13} className="shrink-0 text-[var(--text-secondary)]" />
                <input
                  type="email"
                  required
                  autoComplete="username"
                  value={employeeEmail}
                  onChange={(event) => {
                    setEmployeeEmail(event.target.value)
                    setEmployeeKey('custom')
                  }}
                  placeholder="user@revokelab.test"
                  aria-label="Employee email"
                  className={inputClass}
                />
              </div>
              <div className="flex items-center gap-2">
                <LockKeyhole size={13} className="shrink-0 text-[var(--text-secondary)]" />
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={employeePassword}
                  onChange={(event) => {
                    setEmployeePassword(event.target.value)
                    setEmployeeKey('custom')
                  }}
                  placeholder="Password"
                  aria-label="Employee password"
                  className={inputClass}
                />
              </div>
            </div>

            {employeeError && (
              <p className="mt-3 rounded-[8px] border border-[#EF4444]/50 bg-[#EF4444]/10 px-3 py-2 text-[12px] leading-4 text-[#EF4444]">
                {employeeError}
              </p>
            )}

            <button
              type="submit"
              disabled={employeeBusy}
              className={cn(
                submitClass,
                'mt-4 border',
                employeeKey === 'alice'
                  ? 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B] hover:bg-[#F59E0B] hover:text-[#080808]'
                  : 'border-[#10B981]/60 bg-[#10B981]/15 text-[#10B981] hover:bg-[#10B981] hover:text-[#080808]',
              )}
            >
              {employeeBusy ? (
                <LoaderCircle size={14} className="animate-spin" />
              ) : (
                <UserRound size={14} />
              )}
              {employeeBusy ? 'Authenticating with Supabase' : 'Enter Employee Workspace'}
              <ArrowRight size={14} />
            </button>
          </form>
        </div>
      </div>
    </section>
  )
}
