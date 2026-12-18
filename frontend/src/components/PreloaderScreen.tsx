import { AnimatePresence, motion } from 'framer-motion'
import { ArrowRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

interface PreloaderScreenProps {
  onComplete: () => void
}

const LETTERS = ['R', 'E', 'V', 'O', 'K', 'E', 'L', 'A', 'B']
const SMOOTH_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1]

/**
 * Smooth 4-act kinetic motion-graphics preloader:
 * 1. Staggered monolith blocks rise with subtle chromatic sheen
 * 2. Blur-to-sharp REVOKELAB wordmark glides in and converges inward
 * 3. Stadium zero-trust aperture locks with rotating indigo/emerald halo
 * 4. Aperture expands seamlessly into the 3D LandingPage canvas
 */
export function PreloaderScreen({ onComplete }: PreloaderScreenProps) {
  const [visible, setVisible] = useState(true)
  const [phase, setPhase] = useState<'blocks' | 'wordmark' | 'aperture' | 'expand'>('blocks')
  const [progress, setProgress] = useState(0)
  const completeRef = useRef(onComplete)
  const dismissedRef = useRef(false)
  completeRef.current = onComplete

  const dismiss = () => {
    if (dismissedRef.current) return
    dismissedRef.current = true
    setPhase('expand')
    window.setTimeout(() => {
      setVisible(false)
      window.setTimeout(() => {
        document.body.classList.remove('is-loading')
        completeRef.current()
      }, 720)
    }, 480)
  }

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      completeRef.current()
      return
    }

    document.body.classList.add('is-loading')
    const started = performance.now()
    const totalDuration = 3600
    let raf = 0

    const tick = (now: number) => {
      const elapsed = now - started
      const t = Math.min(1, elapsed / totalDuration)
      // Smooth ease-out progress curve
      const eased = 1 - Math.pow(1 - t, 2.2)
      setProgress(eased * 100)
      if (t < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)

    const t1 = window.setTimeout(() => setPhase('wordmark'), 780)
    const t2 = window.setTimeout(() => setPhase('aperture'), 2050)
    const t3 = window.setTimeout(() => dismiss(), totalDuration)

    return () => {
      document.body.classList.remove('is-loading')
      cancelAnimationFrame(raf)
      window.clearTimeout(t1)
      window.clearTimeout(t2)
      window.clearTimeout(t3)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="revokelab-preloader"
          className="fixed inset-0 z-[120] flex flex-col items-center justify-center overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]"
          initial={{ opacity: 1 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.72, ease: SMOOTH_EASE }}
        >
          {/* Subtle atmospheric chromatic backdrop */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <motion.div
              animate={{ scale: [1, 1.08, 1], opacity: [0.85, 1, 0.85] }}
              transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut' }}
              className="absolute top-[14%] left-[18%] h-[420px] w-[420px] rounded-full bg-[#6366F1]/[0.15] blur-[130px]"
            />
            <motion.div
              animate={{ scale: [1.05, 0.96, 1.05], opacity: [0.8, 1, 0.8] }}
              transition={{ duration: 5.5, repeat: Infinity, ease: 'easeInOut' }}
              className="absolute right-[18%] bottom-[14%] h-[420px] w-[420px] rounded-full bg-[#10B981]/[0.13] blur-[130px]"
            />
            <div className="absolute top-[45%] left-[50%] h-[320px] w-[320px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#E5A93C]/[0.08] blur-[110px]" />
          </div>

          {/* Top corner metadata */}
          <motion.div
            animate={{ opacity: phase === 'expand' ? 0 : 1, y: phase === 'expand' ? -8 : 0 }}
            transition={{ duration: 0.4, ease: SMOOTH_EASE }}
            className="absolute inset-x-6 top-6 flex items-center justify-between sm:inset-x-10 sm:top-8"
          >
            <span className="font-mono text-[10px] font-medium uppercase tracking-[0.22em] text-[var(--text-secondary)]">
              RevokeLab // Secure Boot
            </span>
            <span className="font-mono text-[10px] font-medium uppercase tracking-[0.2em] text-[#10B981]">
              {Math.round(progress).toString().padStart(3, '0')}%
            </span>
          </motion.div>

          {/* Center Kinetic Stage */}
          <div className="relative flex h-[240px] w-full max-w-[920px] items-center justify-center px-6">
            {/* Act 1: 4 Staggered Kinetic Monolith Blocks */}
            <AnimatePresence mode="wait">
              {phase === 'blocks' && (
                <motion.div
                  key="act-blocks"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, scale: 0.92, filter: 'blur(6px)' }}
                  transition={{ duration: 0.42, ease: SMOOTH_EASE }}
                  className="grid w-full max-w-[640px] grid-cols-4 gap-3 sm:gap-4"
                >
                  {[
                    { h: 0.72, accent: 'from-[#6366F1]/30 to-[var(--text-primary)]' },
                    { h: 0.96, accent: 'from-[#8B5CF6]/25 to-[var(--text-primary)]' },
                    { h: 0.84, accent: 'from-[#10B981]/30 to-[var(--text-primary)]' },
                    { h: 0.64, accent: 'from-[#E5A93C]/25 to-[var(--text-primary)]' },
                  ].map((item, idx) => (
                    <motion.div
                      key={idx}
                      initial={{ scaleY: 0, opacity: 0, y: 28 }}
                      animate={{ scaleY: 1, opacity: 1, y: 0 }}
                      transition={{
                        duration: 0.56,
                        delay: idx * 0.07,
                        ease: SMOOTH_EASE,
                      }}
                      style={{ originY: 1, height: `${Math.round(item.h * 136)}px` }}
                      className={`self-end rounded-[8px] bg-gradient-to-t ${item.accent}`}
                    />
                  ))}
                </motion.div>
              )}

              {/* Act 2: Smooth Blur-to-Sharp Wordmark */}
              {phase === 'wordmark' && (
                <motion.div
                  key="act-wordmark"
                  initial={{ opacity: 0, y: 18, filter: 'blur(8px)' }}
                  animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                  exit={{ scale: 0.36, opacity: 0, filter: 'blur(10px)' }}
                  transition={{ duration: 0.52, ease: SMOOTH_EASE }}
                  className="flex items-center justify-center overflow-hidden"
                >
                  <div className="flex items-center gap-[0.04em] font-display text-[clamp(2.4rem,8vw,6.2rem)] font-bold leading-none tracking-[-0.04em] text-[var(--text-primary)]">
                    {LETTERS.map((char, idx) => (
                      <motion.span
                        key={idx}
                        initial={{ y: 36, opacity: 0 }}
                        animate={{ y: 0, opacity: 1 }}
                        transition={{
                          duration: 0.48,
                          delay: idx * 0.028,
                          ease: SMOOTH_EASE,
                        }}
                      >
                        {char}
                      </motion.span>
                    ))}
                  </div>
                </motion.div>
              )}

              {/* Act 3 & 4: Stadium Aperture Lock -> Smooth Portal Expansion */}
              {(phase === 'aperture' || phase === 'expand') && (
                <motion.div
                  key="act-aperture"
                  initial={{ scale: 0.5, opacity: 0, filter: 'blur(6px)' }}
                  animate={
                    phase === 'expand'
                      ? { scale: 22, opacity: 0, filter: 'blur(0px)' }
                      : { scale: 1, opacity: 1, filter: 'blur(0px)' }
                  }
                  transition={
                    phase === 'expand'
                      ? { duration: 0.82, ease: [0.76, 0, 0.24, 1] }
                      : { duration: 0.52, ease: SMOOTH_EASE }
                  }
                  className="relative flex items-center justify-center"
                >
                  <div className="relative flex h-[96px] w-[168px] items-center justify-center rounded-full border-[18px] border-[var(--text-primary)] shadow-[0_0_64px_rgba(99,102,241,0.32)] sm:h-[112px] sm:w-[196px] sm:border-[22px]">
                    <motion.div
                      animate={{ scale: [1, 1.24, 1], opacity: [0.85, 1, 0.85] }}
                      transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
                      className="h-3.5 w-3.5 rounded-full bg-[#10B981] shadow-[0_0_20px_#10B981]"
                    />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Bottom Status & Skip Action */}
          <motion.div
            animate={{ opacity: phase === 'expand' ? 0 : 1, y: phase === 'expand' ? 8 : 0 }}
            transition={{ duration: 0.35, ease: SMOOTH_EASE }}
            className="mt-6 flex w-[min(86vw,440px)] flex-col items-center"
          >
            <div className="h-[2px] w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#6366F1] via-[#E5A93C] to-[#10B981] transition-[width] duration-75"
                style={{ width: `${progress}%` }}
              />
            </div>

            <div className="mt-4 flex w-full items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--text-secondary)]">
                {phase === 'blocks'
                  ? 'Initializing trust boundary'
                  : phase === 'wordmark'
                    ? 'Calibrating 3D observatory'
                    : 'Entering zero-trust plane'}
              </span>

              <button
                type="button"
                onClick={dismiss}
                className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
              >
                Skip <ArrowRight size={11} />
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
