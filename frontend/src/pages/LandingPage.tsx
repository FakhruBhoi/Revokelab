import { ArrowUpRight } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { AboutTeamSection } from '../components/AboutTeamSection'
import { LoginPortalSection } from '../components/LoginPortalSection'
import { SpotlightLogo } from '../components/SpotlightLogo'
import { HelicalTorusBackdrop } from '../components/three/HelicalTorusBackdrop'
import { HeroMeshGraph } from '../components/three/HeroMeshGraph'
import { useTelemetry } from '../context/TelemetryContext'
import { gsap, ScrollTrigger } from '../lib/smoothScroll'

const displayFont = "'Syne', 'DM Sans', ui-sans-serif, system-ui, sans-serif"
const serifFont = "'Cormorant Garamond', Georgia, serif"

export function LandingPage() {
  const { verdict, health, apiOnline, state, activeExperimentId } = useTelemetry()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const heroRef = useRef<HTMLElement | null>(null)
  const problemRef = useRef<HTMLElement | null>(null)
  const showcaseRef = useRef<HTMLElement | null>(null)
  const archRef = useRef<HTMLElement | null>(null)

  const verdictName = verdict?.verdict ?? null
  const passed = verdictName === 'PASS'
  const failed = verdictName === 'FAIL'
  const running = activeExperimentId !== null && !verdictName

  const outcomeWord = failed ? '403' : passed ? 'VERIFIED' : 'ISOLATED'
  const latency = Math.round(
    verdict?.latency_breakdown?.total_delta_ms ?? health?.cloud.latency_ms ?? 0,
  )

  const statusHeadline = failed
    ? 'FAIL — Post-Cutoff Leak Observed'
    : passed
      ? 'PASS — 0 Post-Cutoff Leaks'
      : running
        ? 'RUN IN PROGRESS — Isolation Check'
        : 'IDLE — Awaiting the Next Proof Run'

  const statusCopy = failed
    ? 'A post-cutoff canary reached the revoked socket. The evidence is sealed in the run report.'
    : passed
      ? 'REST reads returned 403 against the RLS wall. The Realtime stream delivered zero canaries after cutoff.'
      : 'Launch a simulator run to compare the revoked target (Alice) against the active control (Bob).'

  const cloudOnline = health?.cloud?.connected ?? apiOnline
  const modeText = health?.cloud?.enforcement_mode
    ? health.cloud.enforcement_mode.replaceAll('_', ' ').toUpperCase()
    : 'STRICT RLS'
  const statusLabel = cloudOnline
    ? `Supabase Online · ${modeText}${health?.cloud?.latency_ms ? ` (${Math.round(health.cloud.latency_ms)} ms)` : ''}`
    : `${apiOnline ? 'Controller Online' : 'Controller Offline'} · ${state.replaceAll('_', ' ')}`

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const ctx = gsap.context(() => {
      if (heroRef.current) {
        gsap.fromTo(
          '.hero-stagger',
          { y: 28, opacity: 0 },
          {
            y: 0,
            opacity: 1,
            stagger: 0.1,
            duration: 0.9,
            ease: 'power3.out',
          },
        )
        gsap.to('.hero-copy', {
          y: -50,
          opacity: 0.15,
          ease: 'none',
          scrollTrigger: {
            trigger: heroRef.current,
            start: 'top top',
            end: 'bottom top',
            scrub: 0.9,
          },
        })
      }

      if (problemRef.current) {
        gsap.fromTo(
          '.problem-reveal',
          { y: 36, opacity: 0 },
          {
            y: 0,
            opacity: 1,
            stagger: 0.12,
            duration: 0.85,
            ease: 'power3.out',
            scrollTrigger: {
              trigger: problemRef.current,
              start: 'top 72%',
            },
          },
        )
      }

      if (showcaseRef.current) {
        gsap.fromTo(
          '.result-word',
          { xPercent: -10, yPercent: 14, scale: 0.94, force3D: true },
          {
            xPercent: 10,
            yPercent: -14,
            scale: 1.06,
            ease: 'none',
            force3D: true,
            scrollTrigger: {
              trigger: showcaseRef.current,
              start: 'top bottom',
              end: 'bottom top',
              scrub: 0.85,
            },
          },
        )
        gsap.fromTo(
          '.kpi-card',
          { y: 48, opacity: 0 },
          {
            y: 0,
            opacity: 1,
            stagger: 0.12,
            duration: 0.8,
            ease: 'power3.out',
            scrollTrigger: {
              trigger: showcaseRef.current,
              start: 'top 72%',
            },
          },
        )
      }

      if (archRef.current) {
        gsap.fromTo(
          '.arch-reveal',
          { y: 36, opacity: 0 },
          {
            y: 0,
            opacity: 1,
            stagger: 0.1,
            duration: 0.8,
            ease: 'power3.out',
            scrollTrigger: {
              trigger: archRef.current,
              start: 'top 75%',
            },
          },
        )
      }
    }, root)

    const frame = requestAnimationFrame(() => ScrollTrigger.refresh())
    return () => {
      cancelAnimationFrame(frame)
      ctx.revert()
    }
  }, [])

  return (
    <div
      ref={rootRef}
      className="relative min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      {/* Subtle atmospheric color washes behind the 3D canvas */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      >
        <div className="absolute -top-[16%] -left-[10%] h-[580px] w-[580px] rounded-full bg-[#6366F1]/[0.11] blur-[140px] dark:bg-[#6366F1]/[0.16]" />
        <div className="absolute top-[34%] -right-[8%] h-[540px] w-[540px] rounded-full bg-[#10B981]/[0.09] blur-[140px] dark:bg-[#10B981]/[0.13]" />
        <div className="absolute top-[62%] left-[12%] h-[420px] w-[420px] rounded-full bg-[#8B5CF6]/[0.08] blur-[130px] dark:bg-[#8B5CF6]/[0.12]" />
        <div className="absolute -bottom-[14%] right-[20%] h-[480px] w-[480px] rounded-full bg-[#E5A93C]/[0.07] blur-[130px] dark:bg-[#E5A93C]/[0.09]" />
      </div>

      {/* Persistent 3D ribbed helical torus choreographed to scroll */}
      <HelicalTorusBackdrop />

      <div className="relative z-10">
        {/* 1. Hero Section (First Screen) */}
        <section
          ref={heroRef}
          className="relative flex min-h-screen w-full flex-col items-center justify-center px-6 pt-24 pb-16 text-center sm:px-10"
        >
          <div className="hero-copy relative mx-auto flex max-w-[820px] flex-col items-center rounded-[32px] px-6 py-10">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -inset-x-10 -inset-y-8 -z-10 rounded-full bg-[radial-gradient(ellipse_at_center,var(--bg-canvas)_20%,transparent_72%)] opacity-80"
            />
            <p className="hero-stagger font-mono text-[11px] font-medium uppercase leading-none tracking-[0.18em] text-[var(--text-primary)]/75">
              REVOKELAB // ZERO-TRUST OBSERVATORY
            </p>

            <h1
              className="hero-stagger mt-6 font-medium leading-[0.96] tracking-[-0.04em] text-[var(--text-primary)] dark:[text-shadow:0_6px_36px_rgba(0,0,0,0.65)]"
              style={{ fontFamily: displayFont, fontSize: 'clamp(2.6rem, 6vw, 5.1rem)' }}
            >
              Revocation is a claim.
              <br />
              This is the{' '}
              <span
                className="font-normal italic tracking-[-0.02em]"
                style={{ fontFamily: serifFont }}
              >
                proof.
              </span>
            </h1>

            <p className="hero-stagger mt-6 max-w-[60ch] text-[15px] leading-[1.7] text-[var(--text-primary)]/80 sm:text-[16px]">
              An automated security testing platform that verifies the exact millisecond a revoked
              user loses access across both REST APIs and live WebSocket streams.
            </p>

            <div className="hero-stagger mt-8 flex flex-wrap items-center justify-center gap-3.5">
              <Link
                to="/simulator"
                className="inline-flex items-center gap-2 rounded-full bg-[var(--text-primary)] px-6 py-3.5 font-mono text-[11px] font-medium uppercase leading-none tracking-[0.12em] text-[var(--bg-canvas)] transition-all hover:opacity-90"
              >
                Launch Simulator <ArrowUpRight size={14} />
              </Link>
              <a
                href="#access-portal"
                className="inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 px-6 py-3.5 font-mono text-[11px] font-medium uppercase leading-none tracking-[0.12em] text-[var(--text-primary)] backdrop-blur-md transition-colors hover:border-[var(--text-secondary)]"
              >
                Sign In Portal
              </a>
            </div>

            <div className="hero-stagger mt-7 inline-flex items-center gap-2.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 px-4 py-2 backdrop-blur-md">
              <span
                className={
                  cloudOnline
                    ? 'h-2 w-2 rounded-full bg-[#10B981] shadow-[0_0_8px_#10B981]'
                    : 'h-2 w-2 rounded-full bg-[#F59E0B]'
                }
              />
              <span className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--text-secondary)]">
                {statusLabel}
              </span>
            </div>
          </div>
        </section>

        {/* 2. The Problem Statement (01 / System Purpose) */}
        <section
          ref={problemRef}
          className="mx-auto flex min-h-[75vh] w-full max-w-[1240px] items-center px-6 py-24 sm:px-10"
        >
          <div className="max-w-[560px]">
            <p className="problem-reveal font-mono text-[11px] font-medium uppercase leading-none tracking-[0.16em] text-[var(--text-secondary)]">
              01 / System Purpose
            </p>
            <h2
              className="problem-reveal mt-5 font-medium leading-[1.03] tracking-[-0.03em] text-[var(--text-primary)] [text-shadow:0_6px_32px_rgba(0,0,0,0.4)]"
              style={{ fontFamily: displayFont, fontSize: 'clamp(2rem, 4vw, 3.3rem)' }}
            >
              Removing a user isn&apos;t the same as{' '}
              <span className="font-normal italic" style={{ fontFamily: serifFont }}>
                revoking
              </span>{' '}
              access.
            </h2>
            <p className="problem-reveal mt-6 border-l border-[var(--border-subtle)] pl-5 text-[15px] leading-[1.75] text-[var(--text-secondary)]">
              Most cloud apps click &ldquo;Remove User&rdquo; in the database while active browser
              sessions, cached tokens, and open Realtime WebSockets keep streaming confidential
              data. RevokeLab acts as an independent auditor that catches those silent leaks.
            </p>
          </div>
        </section>

        {/* 3. Live Result / Verdict Showcase */}
        <section ref={showcaseRef} className="relative overflow-hidden py-24 sm:py-32">
          <div className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center overflow-hidden">
            <span
              className="result-word select-none whitespace-nowrap font-medium leading-none tracking-[-0.05em] text-[var(--text-primary)]/[0.11] dark:text-[var(--text-primary)]/[0.13] will-change-transform"
              style={{ fontFamily: displayFont, fontSize: 'clamp(5.5rem, 19vw, 19rem)' }}
            >
              {outcomeWord}
            </span>
          </div>

          <div className="relative z-10 mx-auto flex w-full max-w-[1240px] justify-end px-6 sm:px-10">
            <div className="w-full max-w-[680px]">
              <div className={cnPanel(failed)}>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="font-mono text-[11px] font-medium uppercase leading-none tracking-[0.16em] text-[var(--text-secondary)]">
                      Live Result / Verdict Showcase
                    </p>
                    <h2
                      className="mt-3 font-medium leading-[1.08] tracking-[-0.03em] text-[var(--text-primary)]"
                      style={{ fontFamily: displayFont, fontSize: 'clamp(1.45rem, 2.5vw, 2rem)' }}
                    >
                      {statusHeadline}
                    </h2>
                    <p className="mt-3 max-w-[540px] text-[14px] leading-[1.6] text-[var(--text-secondary)]">
                      {statusCopy}
                    </p>
                  </div>
                  <span
                    className={
                      failed
                        ? 'rounded-full border border-[#EF4444]/60 bg-[#EF4444]/10 px-3 py-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[#EF4444]'
                        : passed
                          ? 'rounded-full border border-[#10B981]/60 bg-[#10B981]/10 px-3 py-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[#10B981]'
                          : 'rounded-full border border-[var(--border-subtle)] px-3 py-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--text-secondary)]'
                    }
                  >
                    {failed ? 'FAIL' : passed ? 'PASS' : running ? 'ACTIVE' : 'IDLE'}
                  </span>
                </div>

                <div className="mt-6 grid grid-cols-1 gap-3 border-t border-[var(--border-subtle)] pt-5 sm:grid-cols-3">
                  <div>
                    <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--text-secondary)]">
                      Target · Alice
                    </p>
                    <p className="mt-1.5 font-mono text-[13px] text-[#EF4444]">
                      403 Forbidden · RLS
                    </p>
                  </div>
                  <div>
                    <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--text-secondary)]">
                      Control · Bob
                    </p>
                    <p className="mt-1.5 font-mono text-[13px] text-[#10B981]">
                      200 OK · Active
                    </p>
                  </div>
                  <div>
                    <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--text-secondary)]">
                      Measured latency
                    </p>
                    <p className="mt-1.5 font-mono text-[13px] text-[var(--text-primary)]">
                      {latency} ms
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
                {[
                  {
                    value: '403',
                    label: 'RLS Block Verification',
                    copy: 'REST API policies enforce immediate post-revocation denial.',
                  },
                  {
                    value: '0 ms',
                    label: 'Canary Leak Tolerance',
                    copy: 'Zero post-cutoff canaries reach the revoked WebSocket stream.',
                  },
                  {
                    value: '2×',
                    label: 'Control Baseline Proof',
                    copy: 'Target Alice vs. healthy Control Bob verified in one run.',
                  },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="kpi-card rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 p-5 backdrop-blur-md"
                  >
                    <p
                      className="font-medium leading-none tracking-[-0.04em] text-[var(--accent-stat)]"
                      style={{ fontFamily: displayFont, fontSize: 'clamp(2.1rem, 3.5vw, 3rem)' }}
                    >
                      {kpi.value}
                    </p>
                    <p className="mt-3 font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--text-primary)]">
                      {kpi.label}
                    </p>
                    <p className="mt-2 text-[12.5px] leading-[1.55] text-[var(--text-secondary)]">
                      {kpi.copy}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 4. Interactive Architecture Diagram (How It Works) */}
        <section ref={archRef} className="mx-auto w-full max-w-[1280px] px-6 py-20 sm:px-10">
          <div className="arch-reveal grid grid-cols-1 gap-x-[18px] gap-y-3 md:grid-cols-12">
            <p className="font-mono text-[11px] font-medium uppercase leading-none tracking-[0.16em] text-[var(--text-primary)] md:col-span-3">
              HOW IT WORKS // 3 TIERS
            </p>
            <h2
              className="font-medium leading-[1.05] tracking-[-0.03em] text-[var(--text-primary)] md:col-span-9 md:max-w-[780px]"
              style={{ fontFamily: displayFont, fontSize: 'clamp(1.7rem, 3vw, 2.6rem)' }}
            >
              Client Browsers (Alice &amp; Bob) &rarr; Local FastAPI Controller (:8000) &rarr;{' '}
              <span className="font-normal italic" style={{ fontFamily: serifFont }}>
                Supabase Cloud.
              </span>
            </h2>
          </div>

          <div className="arch-reveal mt-6 overflow-hidden rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 backdrop-blur-md">
            <HeroMeshGraph className="h-[440px] w-full sm:h-[500px]" />
          </div>

          <div className="arch-reveal mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
            {[
              {
                title: 'REST & RLS Audit',
                copy: 'Proves database policies block post-revocation reads and writes.',
              },
              {
                title: 'Realtime WS Proof',
                copy: 'Drops a unique canary watermark after cutoff to catch lingering stream leaks.',
              },
              {
                title: 'Control Baseline',
                copy: 'Keeps healthy user Bob active so cloud/network outages aren’t mistaken for security passes.',
              },
            ].map((cap) => (
              <div
                key={cap.title}
                className="rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 p-6 backdrop-blur-md"
              >
                <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--text-primary)]">
                  {cap.title}
                </p>
                <p className="mt-2.5 text-[13.5px] leading-[1.6] text-[var(--text-secondary)]">
                  {cap.copy}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* 5. Dual Role Login Portal (Access Boundary) */}
        <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-[55px] px-6 pb-[55px] sm:px-10">
          <LoginPortalSection />
        </div>

        {/* 6. About the Team & Project (02 / Research & Development) */}
        <AboutTeamSection />

        {/* 7. Footer */}
        <footer className="relative overflow-hidden border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 backdrop-blur-md">
          <div className="mx-auto flex max-w-[1280px] flex-col items-center px-6 py-16 text-center sm:px-10">
            <SpotlightLogo size="lg" ambient />
            <nav className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--text-secondary)]">
              <Link to="/" className="transition-colors hover:text-[var(--text-primary)]">
                Overview
              </Link>
              <Link to="/simulator" className="transition-colors hover:text-[var(--text-primary)]">
                Simulator
              </Link>
              <a
                href="#access-portal"
                className="transition-colors hover:text-[var(--text-primary)]"
              >
                Sign In
              </a>
              <Link to="/workspace" className="transition-colors hover:text-[var(--text-primary)]">
                Workspace
              </Link>
              <Link to="/reports" className="transition-colors hover:text-[var(--text-primary)]">
                Certificates
              </Link>
            </nav>
            <div className="my-8 h-px w-full max-w-[880px] bg-[var(--border-subtle)]" />
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--text-primary)]">
              RevokeLab · Zero-Trust Revocation Observatory
            </p>
            <p className="mt-2 text-[13px] leading-5 text-[var(--text-secondary)]">
              Department of CSE (AI &amp; ML) · Muffakham Jah College of Engineering &amp; Technology
            </p>
          </div>
        </footer>
      </div>
    </div>
  )
}

function cnPanel(failed: boolean): string {
  return [
    'rounded-[16px] border bg-[var(--bg-surface)]/85 p-6 backdrop-blur-md sm:p-8',
    failed ? 'border-[#EF4444]/40' : 'border-[var(--border-subtle)]',
  ].join(' ')
}
