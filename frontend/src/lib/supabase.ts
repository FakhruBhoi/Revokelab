import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || ''
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || ''

export const supabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey)

let client: SupabaseClient | null = null
if (supabaseConfigured) {
  try {
    client = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  } catch (error) {
    console.error('Could not initialise the Supabase client.', error)
  }
}

export const supabase = client

let employeeClient: SupabaseClient | null = null

/**
 * A second client with its own storage key. The workshop uses it so that an
 * Administrator session in the main client is never replaced by an employee
 * sign-in.
 */
export function getEmployeeClient(): SupabaseClient | null {
  if (!supabaseConfigured) return null
  if (!employeeClient) {
    try {
      employeeClient = createClient(supabaseUrl, supabaseAnonKey, {
        auth: {
          storageKey: 'revokelab-employee-auth',
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false,
        },
      })
    } catch (error) {
      console.error('Could not initialise the employee Supabase client.', error)
    }
  }
  return employeeClient
}

export interface ProjectRow {
  id: string
  name: string
  secret_payload?: string | null
  [key: string]: unknown
}

export interface ProjectMessageRow {
  id: string | number
  project_id?: string
  content?: string | null
  message_code?: string | null
  created_at?: string | null
  sender_id?: string | null
  [key: string]: unknown
}

export interface MembershipRow {
  id?: string | number
  project_id: string
  user_id: string
  status?: string | null
  role?: string | null
  revoked_at?: string | null
  [key: string]: unknown
}

function requireClient(): SupabaseClient {
  if (!client) {
    throw new Error(
      'Supabase is not configured. Add SUPABASE_URL and SUPABASE_ANON_KEY to RevokeLab/.env, then restart Vite.',
    )
  }
  return client
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message: unknown }).message)
  }
  return 'Unknown Supabase error'
}

export async function signInUser(email: string, password: string): Promise<Session> {
  const db = requireClient()
  const { data, error } = await db.auth.signInWithPassword({ email, password })
  if (error) throw new Error(error.message)
  if (!data.session) throw new Error('Supabase did not return a session.')
  return data.session
}

export async function signOutUser(): Promise<void> {
  if (!client) return
  await client.auth.signOut({ scope: 'local' })
}

export async function getProject(db: SupabaseClient | null = client): Promise<ProjectRow | null> {
  if (!db) {
    throw new Error(
      'Supabase is not configured. Add SUPABASE_URL and SUPABASE_ANON_KEY to RevokeLab/.env, then restart Vite.',
    )
  }
  const { data, error } = await db.from('projects').select('*').limit(1)
  if (error) throw new Error(error.message)
  return ((data?.[0] as ProjectRow | undefined) ?? null)
}

export async function getMembership(
  projectId: string,
  userId: string,
  db: SupabaseClient | null = client,
): Promise<MembershipRow | null> {
  if (!db) {
    throw new Error(
      'Supabase is not configured. Add SUPABASE_URL and SUPABASE_ANON_KEY to RevokeLab/.env, then restart Vite.',
    )
  }
  const { data, error } = await db
    .from('project_members')
    .select('*')
    .eq('project_id', projectId)
    .eq('user_id', userId)
    .limit(1)
  if (error) throw new Error(error.message)
  return ((data?.[0] as MembershipRow | undefined) ?? null)
}

export async function getProjectMessages(
  projectId: string,
  limit = 30,
  db: SupabaseClient | null = client,
): Promise<ProjectMessageRow[]> {
  if (!db) {
    throw new Error(
      'Supabase is not configured. Add SUPABASE_URL and SUPABASE_ANON_KEY to RevokeLab/.env, then restart Vite.',
    )
  }
  const { data, error } = await db
    .from('project_messages')
    .select('*')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw new Error(error.message)
  return (data ?? []) as ProjectMessageRow[]
}

export function messageText(row: ProjectMessageRow): string {
  if (row.message_code) {
    return [row.message_code, row.content].filter(Boolean).join(' · ')
  }
  return row.content || 'Encrypted project update'
}

export const TEST_USERS = {
  alice: { email: 'alice@revokelab.test', password: 'TestPass123!', label: 'Alice · Target' },
  bob: { email: 'bob@revokelab.test', password: 'TestPass123!', label: 'Bob · Control' },
} as const
