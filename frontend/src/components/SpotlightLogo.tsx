import { useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { gsap } from '../lib/smoothScroll'
import { cn } from '../lib/utils'

interface SpotlightLogoProps {
  size?: 'sm' | 'lg'
  className?: string
  /** Stronger ambient sheen sweep (used in the footer). */
  ambient?: boolean
}

/**
 * /media/logo.png blended cleanly into the navbar/footer:
 * - Light mode: multiply blend removes the light-gray rectangle.
 * - Dark mode: invert + screen blend renders a crisp white wordmark.
 * A continuous diagonal sheen sweeps across the mark and pointer movement
 * tilts it in 3D.
 */
export function SpotlightLogo({ size = 'sm', className, ambient = false }: SpotlightLogoProps) {
  const frameRef = useRef<HTMLSpanElement | null>(null)
  const tiltRef = useRef<HTMLSpanElement | null>(null)
  const [spot, setSpot] = useState({ x: 50, y: 50, active: false })

  useLayoutEffect(() => {
    const tilt = tiltRef.current
    if (!tilt) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const rotateX = gsap.quickTo(tilt, 'rotateX', { duration: 0.5, ease: 'power3.out' })
    const rotateY = gsap.quickTo(tilt, 'rotateY', { duration: 0.5, ease: 'power3.out' })
    const onMove = (event: PointerEvent) => {
      const frame = frameRef.current
      if (!frame) return
      const rect = frame.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const px = (event.clientX - rect.left) / rect.width - 0.5
      const py = (event.clientY - rect.top) / rect.height - 0.5
      rotateY(px * 16)
      rotateX(-py * 12)
    }
    const onLeave = () => {
      rotateX(0)
      rotateY(0)
    }
    const host = frameRef.current
    host?.addEventListener('pointermove', onMove)
    host?.addEventListener('pointerleave', onLeave)
    return () => {
      host?.removeEventListener('pointermove', onMove)
      host?.removeEventListener('pointerleave', onLeave)
    }
  }, [])

  const handleMove = (event: MouseEvent<HTMLSpanElement>) => {
    const rect = frameRef.current?.getBoundingClientRect()
    if (!rect) return
    setSpot({
      x: ((event.clientX - rect.left) / rect.width) * 100,
      y: ((event.clientY - rect.top) / rect.height) * 100,
      active: true,
    })
  }

  const sizeClass =
    size === 'sm'
      ? 'h-8 w-auto max-w-[190px] md:h-9'
      : 'h-20 w-auto max-w-[320px] sm:h-28 sm:max-w-[360px]'

  const sheenStyle: CSSProperties = {
    opacity: spot.active ? 1 : 0,
    background: `radial-gradient(circle at ${spot.x}% ${spot.y}%, var(--spot-core) 0%, var(--spot-mid) 26%, transparent 58%)`,
  }

  return (
    <span
      ref={frameRef}
      onMouseMove={handleMove}
      onMouseLeave={() => setSpot((prev) => ({ ...prev, active: false }))}
      style={{ perspective: '900px' }}
      className={cn('spotlight-logo relative inline-flex shrink-0 items-center justify-center', className)}
    >
      <span
        ref={tiltRef}
        className="relative z-10 inline-flex will-change-transform"
        style={{ transformStyle: 'preserve-3d' }}
      >
        <img
          src="/media/logo.png"
          alt="RevokeLab"
          draggable={false}
          className={cn(
            'relative z-10 select-none object-contain mix-blend-multiply contrast-125 brightness-105 dark:invert dark:brightness-110 dark:mix-blend-screen',
            sizeClass,
          )}
        />
        <span
          aria-hidden="true"
          className={cn(
            'spotlight-logo-sweep pointer-events-none absolute inset-0 z-20',
            ambient && 'spotlight-logo-sweep-strong',
          )}
        />
        <span
          aria-hidden="true"
          className="spotlight-logo-sheen pointer-events-none absolute inset-[-12%] z-30 transition-opacity duration-300"
          style={sheenStyle}
        />
      </span>
    </span>
  )
}
