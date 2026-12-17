import { motion } from 'framer-motion'
import {
  Activity,
  ArrowUpRight,
  Cloud,
  FileSearch,
  RadioTower,
  ShieldCheck,
  TerminalSquare,
} from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertBannerStack } from '../components/admin/AlertBannerStack'
import { BackendXRayDrawer } from '../components/admin/BackendXRayDrawer'
import { ChannelMatrixCards } from '../components/admin/ChannelMatrixCards'
import { ChaosSwitchCard } from '../components/admin/ChaosSwitchCard'
import { ExperimentLauncher } from '../components/admin/ExperimentLauncher'
import { ExposureRaceBar } from '../components/admin/ExposureRaceBar'
import { VerdictStamp } from '../components/ui'
import { useTelemetry } from '../context/TelemetryContext'
import { formatMode, formatRelative } from '../lib/utils'

export function AdminXRayPage() {
  const [xrayOpen, setXrayOpen] = useState(false)
  const {
    health,
    healthError,
    apiOnline,
    connectionState,
    activeExperimentId,
    verdict,
    lastTelemetryAt,
  } = useTelemetry()

  return (
    <div className="mx-auto max-w-[1580px] px-4 pb-20 pt-8 sm:px-7 lg:px-10 lg:pt-10">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-5">
        <div>
          <p className="font-mono text-[9px] uppercase tracking-[0.28em] text-[#E5A93C]/60">
            Control plane / local authority
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-x-5 gap-y-2">
            <h1 className="font-display text-4xl font-bold tracking-[-0.055em] text-white sm:text-5xl">
              Admin X-Ray
            </h1>
            <span className="editorial-script mb-1 text-3xl text-[#E5A93C]/85 sm:text-4xl">See the unseen.</span>
          </div>
          <p className="mt-4 max-w-xl text-xs leading-6 text-[#94A3B8]">
            Drive the revocation plane, change the cloud contract, and read the raw evidence.
            Every frame below comes from a live Supabase run.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-2 rounded-full border border-white/[0.08] bg-black/20 px-3 py-2 font-mono text-[8px] uppercase tracking-[0.14em] text-white/35">
            <RadioTower size={11} className={connectionState === 'live' ? 'text-emerald-300/65' : 'text-rose-300/65'} />
            WS {connectionState}
          </span>
          <span className="flex items-center gap-2 rounded-full border border-white/[0.08] bg-black/20 px-3 py-2 font-mono text-[8px] uppercase tracking-[0.14em] text-white/35">
            <Cloud size={11} className={health?.cloud.connected ? 'text-emerald-300/65' : 'text-rose-300/65'} />
            {apiOnline ? `${Math.round(health?.cloud.latency_ms ?? 0)} ms` : 'offline'}
          </span>
          <button type="button" onClick={() => setXrayOpen(true)} className="ghost-button !px-4 !py-2">
            <TerminalSquare size={13} />
            Backend X-Ray
            <ArrowUpRight size={12} />
          </button>
        </div>
      </div>

      {healthError && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-amber-400/20 bg-amber-400/[0.045] px-4 py-3 text-[10px] text-amber-100/65">
          <span className="flex items-center gap-2">
            <Activity size={12} /> {healthError}
          </span>
          <span className="font-mono text-[8px] uppercase tracking-[0.14em] text-amber-200/35">Controller voice</span>
        </div>
      )}

      <div className="relative mb-4 overflow-hidden rounded-2xl border border-white/[0.06] bg-[#08110f]/60 px-4 py-3 backdrop-blur-xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <span className="flex items-center gap-2 font-mono text-[8px] uppercase tracking-[0.16em] text-white/30">
              <span className="h-1.5 w-1.5 rounded-full bg-[#E5A93C]" />
              {activeExperimentId ? `Experiment #${activeExperimentId}` : 'No active experiment'}
            </span>
            <span className="font-mono text-[8px] uppercase tracking-[0.13em] text-white/22">
              mode · {formatMode(health?.cloud.enforcement_mode)}
            </span>
            <span className="font-mono text-[8px] uppercase tracking-[0.13em] text-white/22">
              evidence · {formatRelative(lastTelemetryAt)}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <VerdictStamp
              verdict={verdict?.verdict ?? null}
              compact
              pendingLabel={activeExperimentId ? 'IN PROGRESS' : 'IDLE'}
            />
            <Link to="/reports" className="flex items-center gap-1 font-mono text-[8px] uppercase tracking-[0.12em] text-white/30 hover:text-white/60">
              <FileSearch size={10} /> Archive
            </Link>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-4">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45 }}
          className="col-span-12 lg:col-span-7"
        >
          <ChaosSwitchCard />
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.06 }}
          className="col-span-12 lg:col-span-5"
        >
          <ExperimentLauncher />
        </motion.div>

        <div className="col-span-12">
          <ExposureRaceBar />
        </div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-60px' }}
          transition={{ duration: 0.45 }}
          className="col-span-12 lg:col-span-7"
        >
          <ChannelMatrixCards />
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-60px' }}
          transition={{ duration: 0.45, delay: 0.06 }}
          className="col-span-12 lg:col-span-5"
        >
          <AlertBannerStack />
        </motion.div>

        <div className="col-span-12 mt-1 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/[0.055] bg-white/[0.012] px-5 py-4">
          <div className="flex items-center gap-3">
            <ShieldCheck size={15} className="text-emerald-300/55" />
            <div>
              <p className="text-[11px] font-medium text-white/60">The local controller holds one run lock at a time.</p>
              <p className="mt-1 font-mono text-[8px] uppercase tracking-[0.12em] text-white/22">
                Admin client · service role boundary · user clients remain isolated
              </p>
            </div>
          </div>
          <button type="button" onClick={() => setXrayOpen(true)} className="flex items-center gap-1.5 font-mono text-[8px] uppercase tracking-[0.14em] text-[#E5A93C]/65 hover:text-[#E5A93C]">
            Inspect raw transport <ArrowUpRight size={11} />
          </button>
        </div>
      </div>

      <BackendXRayDrawer open={xrayOpen} onClose={() => setXrayOpen(false)} />
    </div>
  )
}
