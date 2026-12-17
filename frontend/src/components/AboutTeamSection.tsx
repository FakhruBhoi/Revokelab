import { useLayoutEffect, useRef } from 'react'
import { gsap } from '../lib/smoothScroll'

const displayFont = "'Syne', 'DM Sans', ui-sans-serif, system-ui, sans-serif"
const serifFont = "'Cormorant Garamond', Georgia, serif"

const members = [
  {
    index: '01',
    name: 'Quratulain Nayeem',
    branch: 'AI & Machine Learning Engineering',
    parallaxOffset: 24,
  },
  {
    index: '02',
    name: 'Samia Areej',
    branch: 'AI & Machine Learning Engineering',
    parallaxOffset: 48,
  },
  {
    index: '03',
    name: 'Bushra Vaseem',
    branch: 'AI & Machine Learning Engineering',
    parallaxOffset: 24,
  },
]

export function AboutTeamSection() {
  const sectionRef = useRef<HTMLElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const tiltRef = useRef<HTMLDivElement | null>(null)

  useLayoutEffect(() => {
    const section = sectionRef.current
    const stage = stageRef.current
    const tilt = tiltRef.current
    if (!section || !stage || !tilt) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    gsap.set(tilt, { transformPerspective: 1200, transformStyle: 'preserve-3d' })

    const ctx = gsap.context(() => {
      // Staggered entrance reveal for header + team cards
      gsap.fromTo(
        '.team-reveal',
        { y: 40, opacity: 0 },
        {
          y: 0,
          opacity: 1,
          stagger: 0.12,
          duration: 0.85,
          ease: 'power3.out',
          scrollTrigger: {
            trigger: section,
            start: 'top 76%',
          },
        },
      )

      // Individual scroll-parallax depth per team card
      const plates = gsap.utils.toArray<HTMLElement>('.team-plate')
      plates.forEach((plate, idx) => {
        const offset = members[idx]?.parallaxOffset ?? 28
        gsap.fromTo(
          plate,
          { y: offset },
          {
            y: -offset,
            ease: 'none',
            force3D: true,
            scrollTrigger: {
              trigger: stage,
              start: 'top bottom',
              end: 'bottom top',
              scrub: 0.9,
            },
          },
        )
      })
    }, section)

    // Subtle gyroscopic pointer tilt across the 3-card stage
    const rotateX = gsap.quickTo(tilt, 'rotateX', { duration: 0.65, ease: 'power3.out' })
    const rotateY = gsap.quickTo(tilt, 'rotateY', { duration: 0.65, ease: 'power3.out' })

    const onMove = (event: globalThis.PointerEvent) => {
      const rect = stage.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const px = (event.clientX - rect.left) / rect.width - 0.5
      const py = (event.clientY - rect.top) / rect.height - 0.5
      rotateY(px * 8)
      rotateX(-py * 6)
    }
    const onLeave = () => {
      rotateX(0)
      rotateY(0)
    }

    stage.addEventListener('pointermove', onMove)
    stage.addEventListener('pointerleave', onLeave)

    return () => {
      stage.removeEventListener('pointermove', onMove)
      stage.removeEventListener('pointerleave', onLeave)
      ctx.revert()
      gsap.set(tilt, { clearProps: 'transform' })
    }
  }, [])

  return (
    <section
      ref={sectionRef}
      className="relative bg-transparent py-24 text-[var(--text-primary)] sm:py-32"
    >
      <div className="mx-auto w-full max-w-[1240px] px-6 sm:px-10">
        <div className="mx-auto max-w-[760px] text-center">
          <p className="team-reveal font-mono text-[11px] font-medium uppercase leading-none tracking-[0.18em] text-[var(--text-secondary)]">
            02 / RESEARCH &amp; DEVELOPMENT
          </p>
          <h2
            className="team-reveal mt-5 font-medium leading-[1.03] tracking-[-0.03em] text-[var(--text-primary)]"
            style={{ fontFamily: displayFont, fontSize: 'clamp(2rem, 4.2vw, 3.4rem)' }}
          >
            Engineered for{' '}
            <span className="font-normal italic" style={{ fontFamily: serifFont }}>
              provable
            </span>{' '}
            zero-trust.
          </h2>
          <p className="team-reveal mx-auto mt-5 max-w-[62ch] text-[15px] leading-[1.75] text-[var(--text-secondary)]">
            Automated Zero-Trust access-revocation verification framework exposing stale caches,
            zombie tokens, and post-cutoff canary leaks with cryptographic proof.
          </p>
          <p className="team-reveal mt-4 font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--text-secondary)]/80">
            Department of CSE (AI &amp; ML) · Muffakham Jah College of Engineering &amp; Technology
          </p>
        </div>

        <div ref={stageRef} className="mt-14" style={{ perspective: '1200px' }}>
          <div
            ref={tiltRef}
            className="grid grid-cols-1 gap-5 md:grid-cols-3"
            style={{ transformStyle: 'preserve-3d' }}
          >
            {members.map((member) => (
              <article
                key={member.name}
                className="team-reveal team-plate group relative overflow-hidden rounded-[18px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 p-7 backdrop-blur-md transition-colors duration-300 hover:border-[var(--text-secondary)]/50"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] font-medium tracking-[0.16em] text-[var(--text-secondary)]">
                    RESEARCHER // {member.index}
                  </span>
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--text-secondary)]/40 transition-colors group-hover:bg-[var(--text-primary)]" />
                </div>

                <h3
                  className="mt-6 font-normal tracking-[-0.02em] text-[var(--text-primary)]"
                  style={{ fontFamily: serifFont, fontSize: 'clamp(1.65rem, 2.2vw, 2rem)', lineHeight: 1.12 }}
                >
                  {member.name}
                </h3>

                <div className="mt-5 border-t border-[var(--border-subtle)] pt-4">
                  <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-[var(--text-secondary)]">
                    {member.branch}
                  </p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
