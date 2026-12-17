import { AnimatePresence, motion } from 'framer-motion'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileLock2,
  FileText,
  Minus,
  Plus,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { cn, formatUtc } from '../../lib/utils'

export interface ClassifiedDoc {
  id: string
  name: string
  classification: string
  summary: string
  size: string
  pages: string[][]
}

export const CONFIDENTIAL_DOCS: ClassifiedDoc[] = [
  {
    id: 'architecture',
    name: 'Project_Alpha_ZeroTrust_Architecture.pdf',
    classification: 'TOP SECRET · INTERNAL',
    summary: 'Policy lattice, membership contract and revocation path for Project Alpha.',
    size: '2.4 MB',
    pages: [
      [
        '1.0 PURPOSE',
        'This document defines the Zero-Trust architecture of Project Alpha. Every read and write is authorised by the row level security contract on project_members. A revoked membership must lose data access at the database edge, not in the client.',
        '2.0 TRUST BOUNDARY',
        'The browser holds a JWT. The JWT is a claim, not a grant. Supabase evaluates the policy on each request. A stale token that survives revocation must still receive 403 Forbidden.',
      ],
      [
        '3.0 REVOCATION PATH',
        'The controller writes status = revoked and revoked_at to project_members. PostgREST probes immediately follow. The evidence chain records REST status, Realtime socket state and the canary code.',
        '4.0 OBSERVED FAILURES',
        'Cached grants and permissive Realtime channels keep delivering payloads after the cutoff. These leaks are captured as post-cutoff canaries.',
      ],
      [
        '5.0 EVIDENCE',
        'Each run emits a signed certificate with the revoked_at timestamp, per-probe latency and the verdict. PASS means no post-cutoff delivery on REST or Realtime.',
      ],
    ],
  },
  {
    id: 'vault',
    name: 'Production_API_Keys_Vault.pdf',
    classification: 'RESTRICTED · SECRET',
    summary: 'Rotating service credentials and the sealed project secret reference.',
    size: '812 KB',
    pages: [
      [
        'VAULT INDEX',
        'The production service key is stored in the project row and is readable only while the membership policy allows it. Revocation removes the row from the response, not only the UI.',
        'KEY REFERENCE 9948-ALPHA',
        'The secret is never rendered in client bundles. It is fetched at request time by the protected session.',
      ],
      [
        'ROTATION WINDOW',
        'Rotate the service key every 90 days or on any suspected exposure. A rotation writes a new secret_key value and emits a compliance alert.',
        'BREAK GLASS',
        'Break-glass access requires an Administrator membership with status = active. Any other role receives 403 Forbidden.',
      ],
    ],
  },
  {
    id: 'audit',
    name: 'Q4_Security_Audit_Spec.docx',
    classification: 'CONFIDENTIAL · AUDIT',
    summary: 'Quarterly audit scope, sampling rules and canary expectations.',
    size: '1.1 MB',
    pages: [
      [
        'AUDIT SCOPE',
        'The Q4 review samples every completed revocation run. Each sample must include the REST probe, the Realtime teardown and the canary verdict.',
        'SAMPLING RULE',
        'Select 5 concurrent sessions. Record p50 and p95 latency between the commit and the last delivered frame.',
      ],
      [
        'FINDINGS FORMAT',
        'A finding states the control, the observed behaviour, the exact UTC timestamp and the evidence packet. Missing evidence is a FAIL, not an inconclusive result.',
        'SIGN-OFF',
        'The Administrator signs the certificate after the control plane marks the run as completed.',
      ],
    ],
  },
]

type AccessState = 'idle' | 'checking' | 'granted' | 'denied'

interface DocumentViewerProps {
  doc: ClassifiedDoc | null
  access: AccessState
  revoked: boolean
  checkedAt?: string | null
  latency?: number | null
  onClose: () => void
  onRecheck: () => void
}

export function DocumentViewer({
  doc,
  access,
  revoked,
  checkedAt,
  latency,
  onClose,
  onRecheck,
}: DocumentViewerProps) {
  const [page, setPage] = useState(0)
  const [zoom, setZoom] = useState(1)

  useEffect(() => {
    setPage(0)
    setZoom(1)
  }, [doc?.id])

  useEffect(() => {
    if (!doc) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [doc, onClose])

  const blocked = revoked || access === 'denied'
  const canRead = access === 'granted' && !revoked
  const total = doc?.pages.length ?? 0

  const download = () => {
    if (!doc || !canRead) return
    const body = doc.pages.flat().join('\n\n')
    const blob = new Blob(
      [`REVOKELAB — ${doc.classification}\n${doc.name}\n\n${body}\n`],
      { type: 'text/plain' },
    )
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${doc.name.replace(/\.(pdf|docx)$/, '')}.txt`
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
  }

  return (
    <AnimatePresence>
      {doc && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="obsidian-surface fixed inset-0 z-[120] flex items-start justify-center overflow-y-auto bg-black/75 p-3 backdrop-blur-md sm:items-center sm:p-6"
          data-lenis-prevent
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 14, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.99 }}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            onClick={(event) => event.stopPropagation()}
            className="relative my-auto w-full max-w-4xl overflow-hidden rounded-2xl border border-white/[0.09] bg-[#070d0b] shadow-[0_40px_120px_rgba(0,0,0,0.7)]"
          >
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E5A93C]/25 bg-[#E5A93C]/[0.06] text-[#E5A93C]">
                  <FileText size={14} />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-[11px] font-semibold text-white/80">{doc.name}</p>
                  <p className="mt-0.5 font-mono text-[7px] uppercase tracking-[0.14em] text-rose-300/60">
                    {doc.classification} · {doc.size}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    'flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[7px] uppercase tracking-[0.12em]',
                    access === 'checking'
                      ? 'border-white/12 bg-white/[0.03] text-white/40'
                      : canRead
                        ? 'border-emerald-400/25 bg-emerald-400/[0.07] text-emerald-300'
                        : 'border-rose-400/30 bg-rose-400/[0.09] text-rose-300',
                  )}
                >
                  {access === 'checking' ? (
                    <>checking RLS</>
                  ) : canRead ? (
                    <>
                      <ShieldCheck size={10} /> 200 OK
                    </>
                  ) : (
                    <>
                      <ShieldAlert size={10} /> 403 Forbidden
                    </>
                  )}
                </span>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close document viewer"
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 text-white/45 hover:text-white/80"
                >
                  <X size={14} />
                </button>
              </div>
            </header>

            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-black/25 px-4 py-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setPage((value) => Math.max(0, value - 1))}
                  disabled={page === 0 || blocked}
                  aria-label="Previous page"
                  className="viewer-control"
                >
                  <ChevronLeft size={13} />
                </button>
                <span className="min-w-[64px] text-center font-mono text-[8px] uppercase tracking-[0.1em] text-white/40">
                  {page + 1} / {total || 1}
                </span>
                <button
                  type="button"
                  onClick={() => setPage((value) => Math.min(total - 1, value + 1))}
                  disabled={page >= total - 1 || blocked}
                  aria-label="Next page"
                  className="viewer-control"
                >
                  <ChevronRight size={13} />
                </button>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setZoom((value) => Math.max(0.8, Number((value - 0.1).toFixed(2))))}
                  disabled={blocked}
                  aria-label="Zoom out"
                  className="viewer-control"
                >
                  <Minus size={12} />
                </button>
                <span className="min-w-[46px] text-center font-mono text-[8px] text-white/40">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((value) => Math.min(1.6, Number((value + 0.1).toFixed(2))))}
                  disabled={blocked}
                  aria-label="Zoom in"
                  className="viewer-control"
                >
                  <Plus size={12} />
                </button>
              </div>
              <button
                type="button"
                onClick={download}
                disabled={!canRead}
                className="ghost-button !px-3 !py-1.5 !text-[8px] uppercase tracking-[0.12em]"
              >
                <Download size={11} /> Download
              </button>
            </div>

            <div className="relative bg-[#0a100e] p-3 sm:p-5">
              <div
                className={cn(
                  'relative mx-auto max-h-[58vh] w-full overflow-auto rounded-lg bg-[#0a100e] transition-all duration-500',
                  !canRead && 'blur-[7px] brightness-[0.5] saturate-[0.4]',
                )}
              >
                <div
                  className="mx-auto w-full max-w-[620px] bg-[#f6f2e9] px-6 py-8 text-[#14201c] shadow-[0_20px_60px_rgba(0,0,0,0.45)] transition-transform duration-300 sm:px-10"
                  style={{ transform: `scale(${zoom})`, transformOrigin: 'top center' }}
                >
                  <div className="mb-5 flex items-center justify-between border-b border-[#14201c]/15 pb-2">
                    <span className="font-mono text-[7px] uppercase tracking-[0.2em] text-[#8a1c1c]">
                      Confidential · RevokeLab
                    </span>
                    <span className="font-mono text-[7px] uppercase tracking-[0.16em] text-[#14201c]/45">
                      {doc.id.toUpperCase()}-{String(page + 1).padStart(2, '0')}
                    </span>
                  </div>
                  {(doc.pages[page] ?? []).map((block, index) => {
                    const isHeading = block === block.toUpperCase() && block.length < 48
                    return (
                      <p
                        key={`${page}-${index}`}
                        className={cn(
                          index === 0 ? 'mt-0' : 'mt-4',
                          isHeading
                            ? 'font-mono text-[9px] uppercase tracking-[0.16em] text-[#8a1c1c]'
                            : 'text-[11px] leading-6 text-[#14201c]/85',
                        )}
                      >
                        {block}
                      </p>
                    )
                  })}
                  <p className="mt-8 border-t border-[#14201c]/15 pt-2 font-mono text-[7px] uppercase tracking-[0.14em] text-[#14201c]/35">
                    Property of RevokeLab · do not distribute
                  </p>
                </div>
              </div>

              {!canRead && (
                <div className="absolute inset-3 z-10 flex flex-col items-center justify-center rounded-lg bg-[#050807]/45 px-4 text-center sm:inset-5">
                  <span className="flex h-11 w-11 items-center justify-center rounded-full border border-rose-400/35 bg-rose-500/15 text-rose-300">
                    <FileLock2 size={18} />
                  </span>
                  <p className="mt-3 font-mono text-[10px] uppercase tracking-[0.2em] text-rose-300">
                    403 RLS Access Denied
                  </p>
                  <p className="mt-2 max-w-xs text-[10px] leading-5 text-white/45">
                    {access === 'checking'
                      ? 'The viewer is checking your membership against the cloud policy.'
                      : 'Your membership is revoked. Page navigation and downloads are blocked by the row level security policy.'}
                  </p>
                  <button
                    type="button"
                    onClick={onRecheck}
                    className="ghost-button mt-4 !px-3 !py-1.5 !text-[8px] uppercase tracking-[0.12em]"
                  >
                    Recheck access
                  </button>
                </div>
              )}
            </div>

            <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] px-4 py-2.5 font-mono text-[7px] uppercase tracking-[0.12em] text-white/25">
              <span>RLS check · {checkedAt ? formatUtc(checkedAt, false) : 'pending'}</span>
              <span>{latency !== null && latency !== undefined ? `${latency.toFixed(0)} ms round trip` : 'awaiting response'}</span>
            </footer>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
