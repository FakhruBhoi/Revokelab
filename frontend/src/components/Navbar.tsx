import { AnimatePresence, motion } from 'framer-motion'
import { ArrowLeft, ChevronRight, LogOut, Menu, Moon, ShieldCheck, Sun, X } from 'lucide-react'
import { useEffect, useState, type MouseEvent } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth, type UserRole } from '../context/AuthContext'
import { useTheme } from '../context/ThemeContext'
import { getLenis } from '../lib/smoothScroll'
import { cn } from '../lib/utils'
import { LoginPortalSection } from './LoginPortalSection'
import { SpotlightLogo } from './SpotlightLogo'

const navLinks: Array<{
  to: string
  label: string
  end?: boolean
  roles: UserRole[]
}> = [
  { to: '/', label: 'Overview', end: true, roles: ['guest', 'employee', 'admin'] },
  { to: '/dashboard', label: 'Admin Dashboard', roles: ['admin'] },
  { to: '/simulator', label: 'Simulator', roles: ['guest', 'employee', 'admin'] },
  { to: '/admin', label: 'Admin X-Ray', roles: ['admin'] },
  { to: '/workspace', label: 'Workspace', roles: ['employee', 'admin'] },
  { to: '/reports', label: 'Certificates', roles: ['admin'] },
]

function isLinkActive(pathname: string, link: (typeof navLinks)[number]): boolean {
  if (link.end) return pathname === link.to
  return pathname === link.to || pathname.startsWith(`${link.to}/`)
}

export function Navbar() {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [signInOpen, setSignInOpen] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  const { role, user, signOut, isAdmin } = useAuth()
  const { theme, toggleThemeAt } = useTheme()

  const links = navLinks.filter((link) => link.roles.includes(role))

  const onDeepSurface =
    location.pathname === '/simulator' || location.pathname === '/workspace'
  const backTarget = !onDeepSurface
    ? null
    : isAdmin
      ? { to: '/dashboard', label: 'Return to Dashboard' }
      : role === 'employee'
        ? { to: '/workspace', label: 'Return to Dashboard' }
        : { to: '/', label: 'Return to Dashboard' }

  useEffect(() => {
    setMobileOpen(false)
    setSignInOpen(false)
  }, [location.pathname])

  useEffect(() => {
    const lenis = getLenis()
    if (!signInOpen) {
      lenis?.start()
      return
    }
    lenis?.stop()
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSignInOpen(false)
    }
    window.addEventListener('keydown', close)
    return () => {
      document.body.style.overflow = previous
      window.removeEventListener('keydown', close)
    }
  }, [signInOpen])

  const logout = async () => {
    await signOut()
    setMobileOpen(false)
    navigate('/')
  }

  const handleThemeClick = (event: MouseEvent<HTMLButtonElement>) => {
    toggleThemeAt(event.clientX, event.clientY)
  }

  return (
    <>
      <header className="fixed inset-x-0 top-0 z-50 w-full px-3 pt-3 sm:px-5">
        <nav className="nav-dock relative mx-auto flex h-16 w-full max-w-[1440px] items-center justify-between gap-4 rounded-2xl px-3 sm:px-5">
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <NavLink
              to="/"
              className="flex shrink-0 items-center"
              onClick={() => setMobileOpen(false)}
              aria-label="RevokeLab overview"
            >
              <SpotlightLogo size="sm" />
            </NavLink>
            {backTarget && (
              <Link
                to={backTarget.to}
                className="ghost-pill inline-flex h-8 items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] px-2.5 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--text-primary)] transition-all hover:-translate-y-[1px] hover:border-[var(--text-secondary)]"
              >
                <ArrowLeft size={11} />
                <span className="hidden sm:inline">{backTarget.label}</span>
              </Link>
            )}
          </div>

          <div className="absolute left-1/2 hidden -translate-x-1/2 items-center gap-1 lg:flex">
            {links.map((link) => {
              const active = isLinkActive(location.pathname, link)
              return (
                <NavLink
                  key={link.to}
                  to={link.to}
                  end={link.end}
                  className={cn(
                    'ghost-nav-link relative rounded-[9px] transition-transform duration-200 hover:-translate-y-[1px]',
                    active && 'ghost-nav-link-active font-medium',
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="activeNavPill"
                      className="absolute inset-0 -z-0 rounded-[9px] border border-white/60 bg-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] shadow-[inset_0_1px_0_rgba(255,255,255,0.45)] dark:border-white/12 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    />
                  )}
                  <span className="relative z-10">{link.label}</span>
                </NavLink>
              )
            })}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleThemeClick}
              aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              title={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 text-[var(--text-primary)] backdrop-blur-sm transition-all hover:-translate-y-[1px] hover:border-[var(--text-secondary)]"
            >
              {theme === 'light' ? <Moon size={13} /> : <Sun size={13} />}
            </button>

            {user ? (
              <div className="hidden items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 py-1 pl-3 pr-1 backdrop-blur-sm md:flex">
                <span className="max-w-[110px] truncate whitespace-nowrap font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--text-primary)] min-[1400px]:max-w-[190px] 2xl:max-w-[210px]">
                  {role === 'admin' ? 'ADMIN' : 'EMPLOYEE'} · {user.email}
                </span>
                <button
                  type="button"
                  onClick={() => void logout()}
                  aria-label="Sign out"
                  title="Sign out"
                  className="flex h-6 items-center gap-1 rounded-full border border-[var(--border-subtle)] px-2 font-mono text-[9px] font-medium uppercase tracking-[0.1em] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-canvas)]"
                >
                  <LogOut size={10} />
                  <span>Sign Out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setSignInOpen(true)}
                className="hidden h-8 items-center gap-1.5 rounded-[9px] bg-[var(--text-primary)] px-3 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--bg-canvas)] transition-all hover:-translate-y-[1px] hover:opacity-90 sm:inline-flex"
              >
                <ShieldCheck size={11} />
                Sign In
              </button>
            )}

            <button
              type="button"
              aria-label="Open navigation"
              onClick={() => setMobileOpen((value) => !value)}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface)] lg:hidden"
            >
              {mobileOpen ? <X size={15} /> : <Menu size={15} />}
            </button>
          </div>
        </nav>
      </header>

      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18 }}
            data-lenis-prevent
            className="nav-dock fixed inset-x-4 top-[84px] z-50 max-h-[calc(100svh-100px)] overflow-y-auto rounded-2xl p-2 text-[var(--text-primary)] lg:hidden"
          >
            {links.map((link) => {
              const active = isLinkActive(location.pathname, link)
              return (
                <NavLink
                  key={link.to}
                  to={link.to}
                  end={link.end}
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    'flex items-center justify-between rounded-[10px] px-3 py-2.5 font-mono text-[11px] font-medium uppercase tracking-[0.12em] transition-colors',
                    active
                      ? 'bg-[var(--bg-canvas)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                  )}
                >
                  {link.label}
                  <ChevronRight size={14} />
                </NavLink>
              )
            })}

            <div className="mt-2 border-t border-[var(--border-subtle)] px-1 py-2">
              {user ? (
                <div className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--border-subtle)] px-3 py-2">
                  <span className="min-w-0 truncate font-mono text-[10px] font-medium uppercase tracking-[0.1em]">
                    {role === 'admin' ? 'ADMIN' : 'EMPLOYEE'} · {user.email}
                  </span>
                  <button
                    type="button"
                    onClick={() => void logout()}
                    className="flex h-7 shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] px-2.5 font-mono text-[9px] font-medium uppercase tracking-[0.1em] text-[var(--text-primary)]"
                  >
                    <LogOut size={10} /> Sign Out
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false)
                    setSignInOpen(true)
                  }}
                  className="flex h-9 w-full items-center justify-center gap-1.5 rounded-[9px] bg-[var(--text-primary)] px-3 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--bg-canvas)]"
                >
                  <ShieldCheck size={12} /> Sign In Portal
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {signInOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            data-lenis-prevent
            className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-black/70 p-3 backdrop-blur-md sm:items-center sm:p-6"
            onClick={() => setSignInOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              onClick={(event) => event.stopPropagation()}
              className="relative my-auto w-full max-w-4xl overflow-hidden rounded-[24px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-[var(--text-primary)] sm:p-4"
            >
              <button
                type="button"
                onClick={() => setSignInOpen(false)}
                aria-label="Close sign-in portal"
                className="absolute right-4 top-4 z-20 flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
              >
                <X size={14} />
              </button>
              <div className="max-h-[86svh] overflow-y-auto" data-lenis-prevent>
                <LoginPortalSection variant="modal" onComplete={() => setSignInOpen(false)} />
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}
