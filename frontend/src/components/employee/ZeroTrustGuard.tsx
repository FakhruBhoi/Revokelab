import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft,
  Fingerprint,
  KeyRound,
  LockKeyhole,
  RotateCcw,
  TriangleAlert,
} from 'lucide-react'
import { useLayoutEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { formatUtc } from '../../lib/utils'
import { InlineError, Spinner } from '../ui'

interface ZeroTrustGuardProps {
  children: ReactNode
  revoked: boolean
  revokedAt?: string | null
  reason?: string | null
  onRestore?: () => void
  restoring?: boolean
  restoreError?: string | null
  compact?: boolean
  leakCode?: string | null
}

interface DockRect {
  top: number
  left: number
  width: number
  height: number
}

export function ZeroTrustGuard({
  children,
  revoked,
  revokedAt,
  reason,
  onRestore,
  restoring = false,
  restoreError,
  compact = false,
  leakCode,
}: ZeroTrustGuardProps) {
  const navigate = useNavigate()
  const [dockRect, setDockRect] = useState<DockRect | null>(null)
  const [retryingDemo, setRetryingDemo] = useState(false)
  const [retryNotice, setRetryNotice] = useState<string | null>(null)

  const handleRetryDemo = async () => {
    setRetryingDemo(true)
    setRetryNotice(null)
    try {
      await api.reportSecurityAttempt({
        user_email: 'alice@revokelab.test',
        endpoint: '/workspace/chat',
        status_code: 403,
        actor_type: 'EMPLOYEE',
      })
    } catch {
      // Even if controller is offline, show the blocked message cleanly.
    } finally {
      setRetryingDemo(false)
      setRetryNotice('403 Forbidden — Access still blocked. Admin notified.')
    }
  }

  // Compact mode lives inside the dashboard dock scroll box. Track that box so
  // the revoked card is pinned to the visible dock area, not the tall content.
  useLayoutEffect(() => {
    if (!compact || !revoked) {
      setDockRect(null)
      return
    }
    const box = document.querySelector<HTMLElement>('[data-dock-scroll]')
    if (!box) return
    let frame = 0
    const update = () => {
      const rect = box.getBoundingClientRect()
      // Clamp to the part of the dock that is visible in the window so the
      // card is never clipped at the top or bottom edge of the viewport.
      const top = Math.max(rect.top, 0)
      const bottom = Math.min(rect.bottom, window.innerHeight)
      const next: DockRect = {
        top: Math.round(top),
        left: Math.round(rect.left),
        width: Math.round(rect.width),
        height: Math.round(Math.max(bottom - top, 0)),
      }
      setDockRect((prev) =>
        prev &&
        prev.top === next.top &&
        prev.left === next.left &&
        prev.width === next.width &&
        prev.height === next.height
          ? prev
          : next,
      )
      frame = requestAnimationFrame(update)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(box)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [compact, revoked])

  const dockStyle = compact && dockRect ? dockRect : undefined
  const overlayClass = compact
    ? 'fixed z-[115] flex items-start justify-center overflow-y-auto overscroll-contain rounded-[12px] p-2'
    : 'fixed inset-0 z-[115] flex items-start justify-center overflow-y-auto bg-[#050807]/60 p-3 backdrop-blur-md sm:items-center sm:p-6'

  return (
    <div
      className={
        compact
          ? 'relative'
          : 'relative overflow-hidden rounded-2xl border border-white/[0.07] bg-black/10'
      }
    >
      <div
        className={
          revoked
            ? 'pointer-events-none select-none blur-[10px] brightness-[0.55] saturate-[0.5] transition-all duration-700'
            : 'transition-all duration-700'
        }
        aria-hidden={revoked}
      >
        {children}
      </div>

      {typeof document !== 'undefined' && createPortal(
      <AnimatePresence>
        {revoked && (!compact || dockRect) && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.45 }}
            role="alertdialog"
            aria-label="Access revoked"
            style={dockStyle}
            data-lenis-prevent
            className={`obsidian-surface ${overlayClass}`}
          >
            <div className="absolute inset-0 overflow-hidden bg-[#090F0D]" aria-hidden="true">
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_30%,rgba(239,68,68,0.28),transparent_65%)]" />
              <video
                src="/media/lockdown_shutter.mp4"
                autoPlay
                loop
                muted
                playsInline
                className="absolute inset-0 h-full w-full scale-[1.10] object-cover opacity-55"
              />
              <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-[#090F0D]/40 to-black/75" />
            </div>

            <motion.div
              initial={{ y: 16, opacity: 0, scale: 0.98 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              transition={{ delay: 0.1, duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              data-lenis-prevent
              className={cnCard(compact)}
            >
              <div className="flex items-start justify-between gap-4">
                <span className="flex items-center gap-2 rounded-full border border-rose-400/30 bg-rose-400/[0.08] px-3 py-1.5 font-mono text-[8px] uppercase tracking-[0.2em] text-rose-200/85 shadow-[0_0_22px_rgba(244,63,94,0.14)]">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-400" />
                  ZeroTrustGuard sealed
                </span>
                <LockKeyhole size={18} className="shrink-0 text-rose-300/50" />
              </div>

              <h3
                className={
                  compact
                    ? 'mt-3 font-display text-2xl font-extrabold uppercase leading-none tracking-[-0.03em] text-rose-50'
                    : 'mt-5 font-display text-3xl font-extrabold uppercase leading-none tracking-[-0.03em] text-rose-50 sm:text-4xl'
                }
              >
                Access Revoked
              </h3>

              <div className={compact ? 'mt-2.5' : 'mt-3'}>
                <p className="font-mono text-[8px] uppercase tracking-[0.2em] text-white/28">
                  revoked_at · exact UTC
                </p>
                <p className="mt-1 font-mono text-xs text-rose-100/80">{formatUtc(revokedAt)}</p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void handleRetryDemo()}
                    disabled={retryingDemo}
                    className="rounded-md border border-white/12 bg-white/[0.04] px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-white/55 transition-colors hover:border-rose-400/40 hover:text-rose-200 disabled:opacity-50"
                  >
                    {retryingDemo ? 'Retrying…' : 'Retry Access (Demo)'}
                  </button>
                  {retryNotice && (
                    <span className="font-mono text-[10px] text-rose-300/90">
                      {retryNotice}
                    </span>
                  )}
                </div>
              </div>

              <p
                className={
                  compact
                    ? 'mt-3 text-[11px] leading-5 text-white/50'
                    : 'mt-4 text-[11px] leading-5 text-white/50 sm:text-xs sm:leading-6'
                }
              >
                Your project membership was terminated by the Administrator. All active sessions,
                document previews, and write privileges have been suspended.
              </p>
              {reason && !compact && (
                <p className="mt-2 text-[10px] leading-5 text-white/30">{reason}</p>
              )}

              {leakCode && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.3, duration: 0.4 }}
                  className="mt-4 rounded-xl border border-rose-400/35 bg-rose-500/[0.1] p-3 shadow-[0_0_30px_rgba(244,63,94,0.18)]"
                >
                  <p className="flex items-center gap-1.5 font-mono text-[8px] uppercase tracking-[0.16em] text-rose-200/75">
                    <TriangleAlert size={11} /> Post-cutoff canary observed on this socket
                  </p>
                  <p className="mt-1.5 break-all font-mono text-[10px] leading-5 text-rose-50/90">
                    {leakCode}
                  </p>
                </motion.div>
              )}

              <div
                className={
                  compact
                    ? 'mt-4 flex flex-wrap items-center gap-2 border-t border-white/[0.07] pt-3'
                    : 'mt-5 flex flex-wrap items-center gap-2 border-t border-white/[0.07] pt-4'
                }
              >
                <button
                  type="button"
                  onClick={() => navigate('/')}
                  className="gold-button !px-4 !py-2.5 !text-[10px]"
                >
                  <ArrowLeft size={12} /> Acknowledge &amp; Return to Portal
                </button>
                {onRestore && (
                  <button
                    type="button"
                    onClick={onRestore}
                    disabled={restoring}
                    className="flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.055] px-3.5 py-2 text-[10px] font-medium text-white/70 transition-colors hover:bg-white/[0.09] disabled:opacity-50"
                  >
                    {restoring ? <Spinner /> : <RotateCcw size={12} />}
                    {restoring ? 'Rechecking access' : 'Restore Demo Access'}
                  </button>
                )}
              </div>

              {restoreError && (
                <div className="mt-3">
                  <InlineError message={restoreError} />
                </div>
              )}

              <p
                className={
                  compact
                    ? 'mt-2.5 flex items-center gap-1.5 font-mono text-[7px] uppercase tracking-[0.13em] text-white/18'
                    : 'mt-3 flex items-center gap-1.5 font-mono text-[7px] uppercase tracking-[0.13em] text-white/18'
                }
              >
                <KeyRound size={9} /> Controller evidence
                <Fingerprint size={9} className="ml-2" /> RLS + Realtime rechecked
              </p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>,
      document.body,
      )}
    </div>
  )
}

function cnCard(compact: boolean): string {
  return [
    'relative z-10 w-full max-h-full overflow-y-auto rounded-[12px] border border-rose-500/40 bg-[#0C1210]/70 backdrop-blur-md',
    compact ? 'max-w-md p-4' : 'max-w-xl p-5 sm:p-7',
  ].join(' ')
}
