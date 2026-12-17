import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import Lenis from 'lenis'
import { useEffect, type ReactNode } from 'react'

gsap.registerPlugin(ScrollTrigger)

let activeLenis: Lenis | null = null

/** The single Lenis instance driven by the GSAP ticker. */
export function getLenis(): Lenis | null {
  return activeLenis
}

interface SmoothScrollProviderProps {
  children: ReactNode
  enabled?: boolean
}

/**
 * Unified scroll engine: one Lenis instance, one RAF loop via gsap.ticker.
 * ScrollTrigger is updated from the same Lenis scroll event.
 */
export function SmoothScrollProvider({ children, enabled = true }: SmoothScrollProviderProps) {
  useEffect(() => {
    if (!enabled) return
    if (typeof window === 'undefined') return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const lenis = new Lenis({
      lerp: 0.08,
      smoothWheel: true,
      syncTouch: false,
    })
    activeLenis = lenis
    lenis.on('scroll', ScrollTrigger.update)

    const onTick = (time: number) => {
      lenis.raf(time * 1000)
    }
    gsap.ticker.add(onTick)
    gsap.ticker.lagSmoothing(0)

    return () => {
      gsap.ticker.remove(onTick)
      gsap.ticker.lagSmoothing(500, 33)
      lenis.destroy()
      if (activeLenis === lenis) activeLenis = null
    }
  }, [enabled])

  return <>{children}</>
}

export { gsap, ScrollTrigger }
