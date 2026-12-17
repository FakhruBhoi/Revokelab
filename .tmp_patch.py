from pathlib import Path

# 1) index.css: fonts + custom dark variant + insert old-font swaps + append Digit 5 layer
css = Path("frontend/src/index.css")
c = css.read_text(encoding="utf-8")

c = c.replace(
    '@import "tailwindcss";',
    '@import "tailwindcss";\n@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *));',
    1,
)
c = c.replace('--font-sans: "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif;', '--font-sans: "Inter", ui-sans-serif, system-ui, sans-serif;')
c = c.replace('--font-display: "Syne", ui-sans-serif, sans-serif;', '--font-display: "Inter", ui-sans-serif, system-ui, sans-serif;')
c = c.replace('--font-mono: "JetBrains Mono", ui-monospace, monospace;', '--font-mono: "IBM Plex Mono", ui-monospace, monospace;')
c = c.replace('--font-serif: "Cormorant Garamond", Georgia, serif;', '--font-serif: "Inter", ui-sans-serif, system-ui, sans-serif;')
for old, new in [
    ('"Plus Jakarta Sans"', '"Inter"'),
    ('"JetBrains Mono"', '"IBM Plex Mono"'),
    ('"Cormorant Garamond"', '"Inter"'),
    ('"Syne"', '"Inter"'),
]:
    c = c.replace(old, new)

addition = Path(".tmp_d5.css").read_text(encoding="utf-8")
css.write_text(c + addition, encoding="utf-8")

# 2) App.tsx: remove studio chrome, hide global footer on landing
app = Path("frontend/src/App.tsx")
a = app.read_text(encoding="utf-8")
old = """            <div className="studio-shell min-h-screen p-2 sm:p-3">
        <div className="studio-frame relative min-h-[calc(100svh-16px)] overflow-x-clip rounded-[22px] border border-white/[0.055] sm:min-h-[calc(100svh-24px)] sm:rounded-[28px]">
          <div className="pointer-events-none fixed inset-x-0 top-0 z-0 h-[520px] bg-[radial-gradient(ellipse_at_50%_-20%,rgba(52,211,153,0.045),transparent_68%)]" />
          <div className="pointer-events-none fixed inset-y-0 right-0 z-0 w-[480px] bg-[radial-gradient(ellipse_at_100%_40%,rgba(229,169,60,0.032),transparent_65%)]" />

          <Navbar />"""
new = """        <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
          <Navbar />"""
if old not in a:
    raise SystemExit("MISSING app shell open")
a = a.replace(old, new, 1)

old_footer = """          <footer className="relative z-10 mx-auto mt-6 flex max-w-[1580px] flex-wrap items-center justify-between gap-4 border-t border-white/[0.055] px-5 py-6 font-mono text-[8px] uppercase tracking-[0.14em] text-white/20 sm:px-8 lg:px-10">"""
new_footer = """          {location.pathname !== '/' && (
          <footer className="relative z-10 mx-auto mt-6 flex max-w-[1580px] flex-wrap items-center justify-between gap-4 border-t border-[var(--border-structural)] px-5 py-6 font-mono text-[10px] uppercase tracking-[0.72px] text-[var(--text-secondary)] sm:px-8 lg:px-10">"""
if old_footer not in a:
    raise SystemExit("MISSING app footer open")
a = a.replace(old_footer, new_footer, 1)

old_footer_end = """          </footer>
        </div>
      </div>
    </TelemetryProvider>"""
new_footer_end = """          </footer>
          )}
        </div>
    </TelemetryProvider>"""
if old_footer_end not in a:
    raise SystemExit("MISSING app footer close")
a = a.replace(old_footer_end, new_footer_end, 1)
app.write_text(a, encoding="utf-8")

# 3) ZeroTrustGuard: gate video + scrim + translucent card
guard = Path("frontend/src/components/employee/ZeroTrustGuard.tsx")
g = guard.read_text(encoding="utf-8")
old_video = """            <div className="absolute inset-0 overflow-hidden">
              <CleanMediaFrame
                src="/media/lockdown_shutter.mp4"
                alt="Security shutter"
                className="h-full w-full"
                mediaClassName="opacity-40 saturate-0"
                fallback={
                  <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_20%,rgba(244,63,94,0.24),transparent_62%)]" />
                }
              />
              <div className="absolute inset-0 bg-[#050807]/72 backdrop-blur-xl" />
              <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-transparent via-rose-500 to-transparent shadow-[0_0_24px_rgba(244,63,94,0.65)]" />
            </div>"""
new_video = """            <div className="absolute inset-0 overflow-hidden bg-[#090F0D]" aria-hidden="true">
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
            </div>"""
if old_video not in g:
    raise SystemExit("MISSING guard video block")
g = g.replace(old_video, new_video, 1)

old_card = """    'relative z-10 w-full max-h-full overflow-y-auto rounded-2xl border border-rose-400/20 bg-[#0b0f11]/92 shadow-[0_40px_120px_rgba(0,0,0,0.6)] backdrop-blur-2xl',"""
new_card = """    'relative z-10 w-full max-h-full overflow-y-auto rounded-[12px] border border-rose-500/40 bg-[#0C1210]/70 backdrop-blur-md',"""
if old_card not in g:
    raise SystemExit("MISSING guard card class")
g = g.replace(old_card, new_card, 1)
g = g.replace("import { CleanMediaFrame } from '../CleanMediaFrame'\n", "", 1)
# compact overlay should clip the gate video inside the dock bounds
g = g.replace(
    "    ? 'fixed z-[115] flex items-start justify-center overflow-y-auto overscroll-contain p-2'",
    "    ? 'fixed z-[115] flex items-start justify-center overflow-y-auto overscroll-contain rounded-[12px] p-2'",
    1,
)
guard.write_text(g, encoding="utf-8")

print("patched css, app shell, guard")
