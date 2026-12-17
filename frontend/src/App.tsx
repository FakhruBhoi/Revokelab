import { AnimatePresence } from 'framer-motion'
import { ArrowUpRight, LockKeyhole, ShieldAlert } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Navbar } from './components/Navbar'
import { PageTransition } from './components/PageTransition'
import { PreloaderScreen } from './components/PreloaderScreen'
import { SpotlightLogo } from './components/SpotlightLogo'
import { AuthProvider, useAuth } from './context/AuthContext'
import { TelemetryProvider } from './context/TelemetryContext'
import { ThemeProvider } from './context/ThemeContext'
import { getLenis, SmoothScrollProvider } from './lib/smoothScroll'
import { AdminDashboard } from './pages/AdminDashboard'
import { AdminXRayPage } from './pages/AdminXRayPage'
import { AuditReportsPage } from './pages/AuditReportsPage'
import { EmployeeWorkspace } from './pages/EmployeeWorkspace'
import { LandingPage } from './pages/LandingPage'
import { SplitBrainSimulator } from './pages/SplitBrainSimulator'

function NotFound() {
  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center px-6 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full border border-[var(--border-subtle)] text-[var(--text-secondary)]">
        <LockKeyhole size={18} />
      </span>
      <p className="mt-5 font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--text-secondary)]">
        404 / sealed route
      </p>
      <h1 className="mt-3 text-4xl font-medium tracking-[-0.04em] text-[var(--text-primary)]">
        This surface does not exist.
      </h1>
      <Link to="/" className="ghost-button mt-6">
        Return to the observatory <ArrowUpRight size={13} />
      </Link>
    </div>
  )
}

function AccessGate({ role }: { role: 'admin' | 'workspace' }) {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-6 text-center">
      <div>
        <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border-subtle)] text-[var(--text-secondary)]">
          <LockKeyhole size={16} />
        </span>
        <p className="mt-4 font-mono text-[9px] uppercase tracking-[0.16em] text-[var(--text-secondary)]">
          {role === 'admin' ? 'Checking administrator session' : 'Checking cloud identity'}
        </p>
      </div>
    </div>
  )
}

function ClearanceRequired() {
  const { role } = useAuth()
  return (
    <div className="flex min-h-[68vh] items-center justify-center px-6 text-center">
      <div className="panel max-w-md p-8">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-[#EF4444]/40 bg-[#EF4444]/10 text-[#EF4444]">
          <ShieldAlert size={20} />
        </span>
        <p className="mt-5 font-mono text-[9px] uppercase tracking-[0.16em] text-[#EF4444]">
          Role-locked surface
        </p>
        <h1 className="mt-2 text-3xl font-medium tracking-[-0.04em] text-[var(--text-primary)]">
          Administrator Clearance Required
        </h1>
        <p className="mt-3 text-xs leading-6 text-[var(--text-secondary)]">
          This route is limited to the Administrator role. Your current session is{' '}
          <span className="font-mono text-[var(--text-primary)]">{role}</span>.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {role === 'employee' && (
            <Link to="/workspace" className="gold-button !px-4 !py-2.5 !text-[10px]">
              Return to My Workspace <ArrowUpRight size={12} />
            </Link>
          )}
          <Link to="/" className="ghost-button !px-4 !py-2.5 !text-[10px]">
            Return to Portal
          </Link>
        </div>
      </div>
    </div>
  )
}

function RequireAdmin({ children }: { children: ReactNode }) {
  const { role, ready } = useAuth()
  if (!ready) return <AccessGate role="admin" />
  if (role !== 'admin') return <ClearanceRequired />
  return <>{children}</>
}

function RequireWorkspace({ children }: { children: ReactNode }) {
  const { role, ready } = useAuth()
  if (!ready) return <AccessGate role="workspace" />
  if (role !== 'employee' && role !== 'admin') {
    return <Navigate to="/#access-portal" replace />
  }
  return <>{children}</>
}

function AppShell() {
  const location = useLocation()
  const [booted, setBooted] = useState(() => {
    try {
      return window.sessionStorage.getItem('revokelab:booted') === '1'
    } catch {
      return false
    }
  })

  useEffect(() => {
    if (location.hash) return
    const resetScroll = () => {
      getLenis()?.scrollTo(0, { immediate: true })
      window.scrollTo(0, 0)
    }
    resetScroll()
    const frame = requestAnimationFrame(resetScroll)
    const timer = window.setTimeout(resetScroll, 320)
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [location.pathname, location.hash])

  const finishBoot = () => {
    try {
      window.sessionStorage.setItem('revokelab:booted', '1')
    } catch {
      // Session storage can be unavailable in private mode.
    }
    setBooted(true)
  }

  if (!booted) {
    return <PreloaderScreen onComplete={finishBoot} />
  }

  return (
    <TelemetryProvider>
      <SmoothScrollProvider>
        <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
          <Navbar />

          <main className={location.pathname === '/' ? 'relative z-10' : 'relative z-10 pt-20'}>
            <AnimatePresence mode="wait" initial={false}>
              <Routes location={location} key={location.pathname}>
                <Route path="/" element={<LandingPage />} />
                <Route
                  path="/dashboard"
                  element={
                    <RequireAdmin>
                      <PageTransition>
                        <AdminDashboard />
                      </PageTransition>
                    </RequireAdmin>
                  }
                />
                <Route
                  path="/simulator"
                  element={
                    <PageTransition>
                      <SplitBrainSimulator />
                    </PageTransition>
                  }
                />
                <Route
                  path="/admin"
                  element={
                    <RequireAdmin>
                      <PageTransition>
                        <AdminXRayPage />
                      </PageTransition>
                    </RequireAdmin>
                  }
                />
                <Route
                  path="/workspace"
                  element={
                    <RequireWorkspace>
                      <PageTransition>
                        <EmployeeWorkspace />
                      </PageTransition>
                    </RequireWorkspace>
                  }
                />
                <Route
                  path="/reports"
                  element={
                    <RequireAdmin>
                      <PageTransition>
                        <AuditReportsPage />
                      </PageTransition>
                    </RequireAdmin>
                  }
                />
                <Route path="*" element={<PageTransition><NotFound /></PageTransition>} />
              </Routes>
            </AnimatePresence>
          </main>

          {location.pathname !== '/' && (
            <footer className="relative z-10 mx-auto mt-10 flex max-w-[1580px] flex-wrap items-center justify-between gap-4 border-t border-[var(--border-subtle)] px-5 py-8 sm:px-8 lg:px-10">
              <div className="flex items-center gap-3">
                <SpotlightLogo size="sm" className="scale-90" />
                <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--text-secondary)]">
                  Zero-trust revocation observatory
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-5 font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--text-secondary)]">
                <Link to="/reports" className="transition-colors hover:text-[var(--text-primary)]">
                  Evidence archive
                </Link>
                <span>Department of CSE (AI &amp; ML), MJCET</span>
              </div>
            </footer>
          )}
        </div>
      </SmoothScrollProvider>
    </TelemetryProvider>
  )
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AppShell />
      </AuthProvider>
    </ThemeProvider>
  )
}
