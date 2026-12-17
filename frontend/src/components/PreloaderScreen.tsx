import { AnimatePresence, motion } from 'framer-motion'
import { ArrowRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { CleanMediaFrame } from './CleanMediaFrame'

interface PreloaderScreenProps {
  onComplete: () => void
}

export function PreloaderScreen({ onComplete }: PreloaderScreenProps) {
  const [visible, setVisible] = useState(true)
  const [progress, setProgress] = useState(0)
  const completeRef = useRef(onComplete)
  completeRef.current = onComplete

  useEffect(() => {
    document.body.classList.add('is-loading')
    const started = performance.now()
    const duration = 4500
    let raf = 0

    const tick = (now: number) => {
      const value = Math.min(100, ((now - started) / duration) * 100)
      setProgress(value)
      if (value < 100) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)

    const timer = window.setTimeout(() => dismiss(), duration)
    return () => {
      document.body.classList.remove('is-loading')
      window.clearTimeout(timer)
      cancelAnimationFrame(raf)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const dismiss = () => {
    if (!visible) return
    setVisible(false)
    window.setTimeout(() => {
      document.body.classList.remove('is-loading')
      completeRef.current()
    }, 850)
  }

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#050807]"
          initial={{ opacity: 1 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, scale: 1.02 }}
          transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_42%,rgba(52,211,153,0.055),transparent_38%),radial-gradient(circle_at_50%_50%,rgba(229,169,60,0.045),transparent_55%)]" />

          <div className="absolute inset-x-5 top-5 flex items-center justify-between sm:inset-x-8 sm:top-7">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-full border border-[#E5A93C]/40 font-display text-sm font-extrabold text-[#E5A93C]">
                R
              </span>
              <span className="font-mono text-[9px] uppercase tracking-[0.28em] text-white/40">
                RevokeLab / Secure boot
              </span>
            </div>
            <span className="hidden font-mono text-[8px] uppercase tracking-[0.22em] text-emerald-300/45 sm:block">
              Zero-trust observatory
            </span>
          </div>

          <div className="relative z-10 flex w-full flex-col items-center px-4">
            <div className="relative aspect-video w-[min(88vw,860px)] overflow-hidden rounded-2xl border border-emerald-400/15 bg-[#050807] shadow-[0_0_80px_rgba(16,185,129,0.12)]">
              <CleanMediaFrame
                src={['/media/loading.mp4', '/media/loading.mpy']}
                alt="RevokeLab secure boot"
                className="h-full w-full"
                mediaClassName="opacity-90"
                fit="contain"
                loop={false}
                preload="auto"
                onEnded={dismiss}
                fallback={<div className="preloader-fallback absolute inset-0" />}
              />
            </div>

            <div className="mt-6 flex w-[min(88vw,560px)] flex-col items-center">
              <div className="mb-2.5 flex w-full items-center justify-between">
                <p className="font-mono text-[8px] uppercase tracking-[0.2em] text-white/30">
                  {progress < 34
                    ? 'Verifying secure enclave'
                    : progress < 70
                      ? 'Binding telemetry channel'
                      : 'Control plane ready'}
                </p>
                <span className="font-mono text-[9px] text-[#E5A93C]">
                  {Math.round(progress).toString().padStart(3, '0')}%
                </span>
              </div>
              <div className="h-px w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-[#E5A93C] shadow-[0_0_14px_rgba(229,169,60,0.65)] transition-[width] duration-150"
                  style={{ width: `${progress}%` }}
                />
              </div>

              <button type="button" onClick={dismiss} className="skip-intro mt-5">
                Enter Observatory <ArrowRight size={12} />
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
