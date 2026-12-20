import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import type { Session } from '@supabase/supabase-js'
import { api, ApiError, reportSecurityAttemptSafe } from '../lib/api'
import { signInUser, signOutUser, supabase, TEST_USERS } from '../lib/supabase'

export type UserRole = 'admin' | 'employee' | 'guest'

export interface AuthIdentity {
  role: Exclude<UserRole, 'guest'>
  email: string
  name: string
  subject?: 'alice' | 'bob'
  userId?: string
}

interface AuthContextValue {
  role: UserRole
  /** Stays true while an Administrator inspects /workspace or /simulator. */
  isAdmin: boolean
  user: AuthIdentity | null
  session: Session | null
  ready: boolean
  signInAdmin: (email: string, password: string) => Promise<void>
  signInEmployee: (email: string, password: string) => Promise<AuthIdentity>
  signOut: () => Promise<void>
}

export const ADMIN_EMAIL = 'admin@revokelab.test'
export const ADMIN_PASSWORD = 'AdminPass123!'
export const ADMIN_ACCESS_DENIED =
  'Access Denied: Account does not have Administrator privileges.'

const IDENTITY_KEY = 'revokelab:auth-identity'
const ROLE_KEY = 'revokelab:auth-role'

const AuthContext = createContext<AuthContextValue | null>(null)

interface MembershipCheck {
  role?: string | null
  status?: string | null
}

function saveIdentity(identity: AuthIdentity | null) {
  try {
    if (identity) {
      window.sessionStorage.setItem(IDENTITY_KEY, JSON.stringify(identity))
      window.sessionStorage.setItem(ROLE_KEY, identity.role)
    } else {
      window.sessionStorage.removeItem(IDENTITY_KEY)
      window.sessionStorage.removeItem(ROLE_KEY)
    }
  } catch {
    // Session storage can be unavailable in private mode.
  }
}

function readIdentity(): AuthIdentity | null {
  try {
    const raw = window.sessionStorage.getItem(IDENTITY_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AuthIdentity>
    if (parsed.role !== 'admin' && parsed.role !== 'employee') return null
    if (typeof parsed.email !== 'string') return null
    return {
      role: parsed.role,
      email: parsed.email,
      name: typeof parsed.name === 'string' ? parsed.name : parsed.email,
      subject: parsed.subject === 'alice' || parsed.subject === 'bob' ? parsed.subject : undefined,
      userId: typeof parsed.userId === 'string' ? parsed.userId : undefined,
    }
  } catch {
    return null
  }
}

function adminIdentity(email?: string | null, userId?: string): AuthIdentity {
  return {
    role: 'admin',
    email: (email || ADMIN_EMAIL).toLowerCase(),
    name: 'Administrator',
    userId,
  }
}

function employeeIdentity(email?: string | null, userId?: string): AuthIdentity {
  const normalized = (email || '').toLowerCase()
  if (normalized === TEST_USERS.alice.email) {
    return {
      role: 'employee',
      email: TEST_USERS.alice.email,
      name: 'Alice',
      subject: 'alice',
      userId,
    }
  }
  if (normalized === TEST_USERS.bob.email) {
    return {
      role: 'employee',
      email: TEST_USERS.bob.email,
      name: 'Bob',
      subject: 'bob',
      userId,
    }
  }
  return {
    role: 'employee',
    email: normalized || 'employee',
    name: normalized.split('@')[0] || 'Employee',
    userId,
  }
}

function isRlsRecursion(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const record = error as { code?: unknown; message?: unknown }
  return (
    record.code === '42P17' ||
    String(record.message || '').toLowerCase().includes('infinite recursion')
  )
}

async function readMembership(userId: string): Promise<MembershipCheck | null> {
  if (!supabase) {
    throw new Error(
      'Supabase is not configured. Add SUPABASE_URL and SUPABASE_ANON_KEY to RevokeLab/.env, then restart Vite.',
    )
  }
  const { data, error } = await supabase
    .from('project_members')
    .select('role,status')
    .eq('user_id', userId)
    .limit(1)
  if (error) throw error
  return ((data?.[0] as MembershipCheck | undefined) ?? null)
}

async function verifyAdminMembership(session: Session): Promise<boolean> {
  try {
    const membership = await readMembership(session.user.id)
    return membership?.role === 'admin' && membership?.status === 'active'
  } catch (error) {
    if (!isRlsRecursion(error)) throw error
    // The hosted project_members SELECT policy currently recurses. The local
    // controller validates the same JWT and reads the same row with the
    // service role, so admin access is still checked against the cloud.
    try {
      const result = await api.verifyAdmin(session.access_token)
      return result.role === 'admin' && result.status === 'active'
    } catch (fallbackError) {
      if (fallbackError instanceof ApiError && fallbackError.status === 403) {
        return false
      }
      throw fallbackError
    }
  }
}

async function resolveIdentity(session: Session): Promise<AuthIdentity> {
  const email = session.user.email || ''
  try {
    const membership = await readMembership(session.user.id)
    if (membership?.role === 'admin' && membership.status === 'active') {
      return adminIdentity(email, session.user.id)
    }
  } catch (error) {
    if (isRlsRecursion(error)) {
      try {
        const result = await api.verifyAdmin(session.access_token)
        if (result.role === 'admin' && result.status === 'active') {
          return adminIdentity(email, session.user.id)
        }
      } catch {
        // A failed fallback must never grant admin. Keep the safe employee role.
      }
    }
  }
  return employeeIdentity(email, session.user.id)
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthIdentity | null>(() =>
    typeof window === 'undefined' ? null : readIdentity(),
  )
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(false)

  const applyIdentity = useCallback((identity: AuthIdentity | null) => {
    setUser(identity)
    saveIdentity(identity)
  }, [])

  useEffect(() => {
    let active = true

    if (!supabase) {
      setReady(true)
      return () => {
        active = false
      }
    }

    void supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return
      if (!data.session) {
        // No live Supabase session: drop any stale saved role.
        applyIdentity(null)
        setSession(null)
        setReady(true)
        return
      }
      setSession(data.session)
      const saved = readIdentity()
      if (saved && saved.email === (data.session.user.email || '').toLowerCase()) {
        setUser(saved)
        setReady(true)
        return
      }
      const identity = await resolveIdentity(data.session)
      if (!active) return
      if (identity.userId === undefined) identity.userId = data.session.user.id
      applyIdentity(identity)
      setReady(true)
    })

    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return
      if (event === 'SIGNED_OUT' || !nextSession) {
        setSession(null)
        applyIdentity(null)
        setReady(true)
        return
      }
      setSession(nextSession)
      if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') return
      const saved = readIdentity()
      if (saved && saved.email === (nextSession.user.email || '').toLowerCase()) {
        setUser(saved)
        return
      }
      void resolveIdentity(nextSession)
        .then((identity) => {
          if (!active) return
          if (identity.userId === undefined) identity.userId = nextSession.user.id
          applyIdentity(identity)
        })
        .catch(() => {
          // Keep the current safe state if the cloud lookup fails.
        })
    })

    return () => {
      active = false
      data.subscription.unsubscribe()
    }
  }, [applyIdentity])

  const signInAdmin = useCallback(
    async (email: string, password: string) => {
      if (!supabase) {
        throw new Error(
          'Supabase is not configured. Add SUPABASE_URL and SUPABASE_ANON_KEY to RevokeLab/.env, then restart Vite.',
        )
      }
      const normalized = email.trim().toLowerCase()
      const { data, error } = await supabase.auth.signInWithPassword({
        email: normalized,
        password,
      })
      if (error) {
        reportSecurityAttemptSafe({
          user_email: normalized || 'unknown@external-probe.io',
          endpoint: '/auth/login',
          status_code: 401,
        })
        throw new Error(error.message)
      }
      if (!data.session) throw new Error('Supabase did not return a session.')

      try {
        const allowed = await verifyAdminMembership(data.session)
        if (!allowed) {
          await signOutUser()
          setSession(null)
          applyIdentity(null)
          throw new Error(ADMIN_ACCESS_DENIED)
        }
      } catch (error) {
        await signOutUser()
        setSession(null)
        applyIdentity(null)
        throw error
      }

      setSession(data.session)
      applyIdentity(adminIdentity(data.session.user.email, data.session.user.id))
      setReady(true)
    },
    [applyIdentity],
  )

  const signInEmployee = useCallback(
    async (email: string, password: string) => {
      const normalized = email.trim().toLowerCase()
      let nextSession: Session
      try {
        nextSession = await signInUser(normalized, password)
      } catch (authError) {
        reportSecurityAttemptSafe({
          user_email: normalized || 'unknown@external-probe.io',
          endpoint: '/auth/login',
          status_code: 401,
        })
        throw authError
      }
      const identity = employeeIdentity(nextSession.user.email, nextSession.user.id)
      setSession(nextSession)
      applyIdentity(identity)
      setReady(true)
      return identity
    },
    [applyIdentity],
  )

  const signOut = useCallback(async () => {
    try {
      await signOutUser()
    } finally {
      setSession(null)
      applyIdentity(null)
    }
  }, [applyIdentity])

  return (
    <AuthContext.Provider
      value={{
        role: user?.role ?? 'guest',
        isAdmin: user?.role === 'admin',
        user,
        session,
        ready,
        signInAdmin,
        signInEmployee,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider')
  return context
}
