import { Download, FileJson, FileText, Globe, RefreshCw, ShieldAlert, UserX } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { cn, formatUtc } from '../../lib/utils'
import type { SecurityAlertRecord } from '../../types/telemetry'
import { InlineError, Spinner } from '../ui'

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

function escapePdfText(value: string): string {
  return value
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
}

/**
 * Generates a clean, dark-header forensic PDF 1.4 document titled
 * "RevokeLab — Security Alerts Log" with zero external dependencies.
 */
function buildAlertsLogPdfBlob(alerts: SecurityAlertRecord[], exportedAt: string): Blob {
  const pageWidth = 612
  const pageHeight = 792
  const marginX = 36
  const rowsPerPage = 32
  const chunks: SecurityAlertRecord[][] = []

  if (alerts.length === 0) {
    chunks.push([])
  } else {
    for (let i = 0; i < alerts.length; i += rowsPerPage) {
      chunks.push(alerts.slice(i, i + rowsPerPage))
    }
  }

  const objects: string[] = []
  const addObject = (body: string) => {
    objects.push(body)
    return objects.length
  }

  const fontRegularId = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const fontMonoId = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>')
  const pagesId = addObject('') // placeholder for Pages dict
  const pageIds: number[] = []

  chunks.forEach((chunk, pageIndex) => {
    const ops: string[] = []

    // Dark forensic header bar
    ops.push('0.043 0.075 0.067 rg')
    ops.push(`0 ${pageHeight - 92} ${pageWidth} 92 re f`)

    // Header accent line
    ops.push('0.898 0.663 0.235 rg')
    ops.push(`0 ${pageHeight - 94} ${pageWidth} 2 re f`)

    // Header title
    ops.push('1 1 1 rg')
    ops.push('BT')
    ops.push(`/F1 17 Tf`)
    ops.push(`${marginX} ${pageHeight - 42} Td`)
    ops.push(`(${escapePdfText('RevokeLab - Security Alerts Log')}) Tj`)
    ops.push('ET')

    // Header metadata
    ops.push('0.78 0.82 0.80 rg')
    ops.push('BT')
    ops.push(`/F2 8.5 Tf`)
    ops.push(`${marginX} ${pageHeight - 64} Td`)
    ops.push(
      `(${escapePdfText(
        `Exported: ${exportedAt}   |   Total Alerts: ${alerts.length}   |   Page ${pageIndex + 1} of ${chunks.length}`,
      )}) Tj`,
    )
    ops.push('ET')

    // Table column header bar
    const tableTop = pageHeight - 122
    ops.push('0.93 0.94 0.95 rg')
    ops.push(`${marginX} ${tableTop - 6} ${pageWidth - marginX * 2} 18 re f`)
    ops.push('0.12 0.14 0.16 rg')
    ops.push('BT')
    ops.push('/F2 8 Tf')
    ops.push(`${marginX + 6} ${tableTop} Td`)
    ops.push(
      `(${escapePdfText(
        'UTC TIMESTAMP        ACTOR     IDENTITY / IP / LOCATION               ENDPOINT          CODE  CNT  SEVERITY',
      )}) Tj`,
    )
    ops.push('ET')

    if (chunk.length === 0) {
      ops.push('0.35 0.38 0.42 rg')
      ops.push('BT')
      ops.push('/F1 10 Tf')
      ops.push(`${marginX} ${tableTop - 36} Td`)
      ops.push('(No security alerts recorded in this audit window.) Tj')
      ops.push('ET')
    } else {
      chunk.forEach((alert, rowIdx) => {
        const y = tableTop - 24 - rowIdx * 19
        if (rowIdx % 2 === 1) {
          ops.push('0.97 0.97 0.98 rg')
          ops.push(`${marginX} ${y - 5} ${pageWidth - marginX * 2} 17 re f`)
        }
        const tsRaw = alert.timestamp || alert.created_at || ''
        const ts = tsRaw ? tsRaw.slice(0, 19).replace('T', ' ') : 'unknown'
        const actor = (alert.actor_type || 'EXTERNAL').padEnd(8, ' ').slice(0, 8)
        const source =
          alert.actor_type === 'EMPLOYEE'
            ? `${alert.user_email} (${alert.location || 'Internal'})`
            : `${alert.ip_address || '0.0.0.0'} (${alert.location || 'External'})`
        const sourceCol = source.padEnd(38, ' ').slice(0, 38)
        const endpointCol = (alert.endpoint || '/').padEnd(16, ' ').slice(0, 16)
        const codeCol = String(alert.status_code || 403).padEnd(4, ' ')
        const cntCol = String(alert.attempt_count || 1).padEnd(3, ' ')
        const sevCol = (alert.severity || 'HIGH').slice(0, 8)

        const line = `${ts}  ${actor}  ${sourceCol}  ${endpointCol}  ${codeCol}  ${cntCol}  ${sevCol}`
        ops.push('0.10 0.12 0.14 rg')
        ops.push('BT')
        ops.push('/F2 7.5 Tf')
        ops.push(`${marginX + 6} ${y} Td`)
        ops.push(`(${escapePdfText(line)}) Tj`)
        ops.push('ET')
      })
    }

    const stream = ops.join('\n')
    const contentId = addObject(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
    const pageId = addObject(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontMonoId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    )
    pageIds.push(pageId)
  })

  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`
  const catalogId = addObject(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`)

  let pdf = '%PDF-1.4\n'
  const offsets: number[] = [0]
  objects.forEach((obj, idx) => {
    offsets.push(pdf.length)
    pdf += `${idx + 1} 0 obj\n${obj}\nendobj\n`
  })
  const xrefStart = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF`

  return new Blob([pdf], { type: 'application/pdf' })
}

export function AlertsLogPanel() {
  const [alerts, setAlerts] = useState<SecurityAlertRecord[]>([])
  const [exportedAt, setExportedAt] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const loadAlerts = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await api.exportSecurityAlerts(100)
      setAlerts(Array.isArray(response.alerts) ? response.alerts : [])
      setExportedAt(response.exported_at || new Date().toISOString())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load security alerts log.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadAlerts()
  }, [loadAlerts])

  const handleDownloadJson = () => {
    const payload = {
      title: 'RevokeLab — Security Alerts Log',
      exported_at: exportedAt || new Date().toISOString(),
      count: alerts.length,
      alerts,
    }
    triggerDownload(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      'revokelab-alerts-log.json',
    )
  }

  const handleDownloadPdf = () => {
    const stamp = exportedAt || new Date().toISOString()
    const blob = buildAlertsLogPdfBlob(alerts, stamp)
    triggerDownload(blob, 'revokelab-alerts-log.pdf')
  }

  return (
    <div className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-subtle)] px-5 py-4">
        <div>
          <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-[#E5A93C]">
            Security Audit Archive
          </p>
          <h2 className="mt-1 font-display text-2xl font-bold tracking-[-0.03em] text-[var(--text-primary)]">
            Alerts Log
          </h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Post-revocation access attempts &amp; brute-force events recorded from Supabase{' '}
            <code className="font-mono text-[11px]">security_alerts</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadJson}
            disabled={loading}
            className="ghost-button !rounded-[6px] !px-3.5 !py-2 !font-mono !text-[10px] !uppercase !tracking-[0.08em]"
          >
            <FileJson size={13} />
            Download JSON
          </button>
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={loading}
            className="gold-button !px-3.5 !py-2 !text-[10px]"
          >
            <Download size={12} />
            Download PDF
          </button>
          <button
            type="button"
            onClick={() => void loadAlerts()}
            disabled={loading}
            className="ghost-button !rounded-[6px] !px-3.5 !py-2 !font-mono !text-[10px] !uppercase !tracking-[0.08em]"
          >
            {loading ? <Spinner /> : <RefreshCw size={12} />}
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4">
          <InlineError message={error} />
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] border-collapse text-left">
          <thead>
            <tr className="border-b border-[var(--border-subtle)] bg-white/[0.02] font-mono text-[9px] uppercase tracking-[0.16em] text-[var(--text-secondary)]">
              <th className="px-4 py-3">Timestamp</th>
              <th className="px-4 py-3">Actor Type</th>
              <th className="px-4 py-3">Identity / IP / Location</th>
              <th className="px-4 py-3">Endpoint</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Attempts</th>
              <th className="px-4 py-3">Severity</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)] font-mono text-[11px]">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-12 text-center text-[var(--text-secondary)]">
                  Loading security alerts log…
                </td>
              </tr>
            ) : alerts.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-12 text-center text-[var(--text-secondary)]">
                  <div className="flex flex-col items-center gap-2">
                    <FileText size={18} className="opacity-40" />
                    <span>No security alerts recorded yet.</span>
                  </div>
                </td>
              </tr>
            ) : (
              alerts.map((alert, idx) => {
                const ts = alert.timestamp || alert.created_at || ''
                const isCritical =
                  alert.severity === 'CRITICAL' ||
                  alert.alert_type === 'BRUTE_FORCE_DETECTED' ||
                  alert.event_type === 'BRUTE_FORCE_DETECTED'
                const isEmployee = alert.actor_type === 'EMPLOYEE'
                return (
                  <tr
                    key={`${alert.id ?? idx}-${ts}-${alert.user_email}`}
                    className="transition-colors hover:bg-white/[0.02]"
                  >
                    <td className="whitespace-nowrap px-4 py-3 text-[var(--text-secondary)]">
                      {ts ? formatUtc(ts, false) : '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.1em]',
                          isEmployee
                            ? 'border-amber-400/40 bg-amber-500/12 text-amber-300'
                            : 'border-rose-400/40 bg-rose-500/12 text-rose-300',
                        )}
                      >
                        {isEmployee ? <UserX size={10} /> : <Globe size={10} />}
                        {alert.actor_type}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[var(--text-primary)]">
                      <div>{alert.user_email}</div>
                      <div className="text-[10px] text-[var(--text-secondary)]">
                        {alert.ip_address || '127.0.0.1'} · {alert.location || 'Unknown'}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-[var(--text-secondary)]">
                      {alert.endpoint}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className="rounded border border-rose-400/30 bg-rose-500/10 px-2 py-0.5 text-[10px] text-rose-300">
                        {alert.status_code}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-[var(--text-primary)]">
                      {alert.attempt_count}x
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.1em]',
                          isCritical
                            ? 'border-rose-400/50 bg-rose-500/20 text-rose-200'
                            : 'border-amber-400/40 bg-amber-500/15 text-amber-200',
                        )}
                      >
                        <ShieldAlert size={10} />
                        {alert.severity}
                      </span>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
