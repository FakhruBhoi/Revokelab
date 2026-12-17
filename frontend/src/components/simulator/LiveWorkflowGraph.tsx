import * as THREE from 'three'
import { Activity, Cloud, Cpu, MonitorSmartphone, RadioTower } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTelemetry } from '../../context/TelemetryContext'
import { useTheme } from '../../context/ThemeContext'
import { cn } from '../../lib/utils'
import type { PacketFrame } from '../../types/telemetry'

interface NodeDef {
  id: string
  label: string
  sub: string
  pos: [number, number, number]
}

interface EdgeDef {
  id: string
  from: string
  to: string
  kind: string
}

const NODE_DEFS: NodeDef[] = [
  { id: 'alice', label: 'Alice · Target', sub: 'TARGET SESSION', pos: [-3.7, 1.15, 0.2] },
  { id: 'bob', label: 'Bob · Control', sub: 'CONTROL SESSION', pos: [-3.7, 0, 0.2] },
  { id: 'admin', label: 'Admin Console', sub: 'COMMAND PLANE', pos: [-3.7, -1.15, 0.2] },

  { id: 'handshake', label: '1. Handshake', sub: 'AUTH & SESSION OPEN', pos: [0, 1.6, 0] },
  { id: 'dispatcher', label: '2. Revocation', sub: 'MEMBERSHIP UPDATE', pos: [0, 0.8, 0] },
  { id: 'hold', label: '3. Cutoff Hold', sub: 'OBSERVATION WINDOW', pos: [0, 0, 0] },
  { id: 'canary', label: '4. Canary Probe', sub: 'POST-CUTOFF WRITE', pos: [0, -0.8, 0] },
  { id: 'verdict', label: '5. Verdict', sub: 'EVIDENCE & PROOF', pos: [0, -1.6, 0] },

  { id: 'auth', label: 'Auth JWT', sub: 'SUPABASE · IDENTITY', pos: [3.7, 1.15, 0.2] },
  { id: 'rls', label: 'PostgreSQL RLS', sub: 'SUPABASE · POLICY', pos: [3.7, 0.38, 0.2] },
  { id: 'realtime', label: 'Realtime WS', sub: 'SUPABASE · STREAM', pos: [3.7, -0.38, 0.2] },
  { id: 'chaos', label: 'Chaos Switch', sub: 'SUPABASE · MODE', pos: [3.7, -1.15, 0.2] },
]

const NODE_BY_ID = new Map(NODE_DEFS.map((node) => [node.id, node]))

const EDGE_DEFS: EdgeDef[] = [
  { id: 'e-alice', from: 'alice', to: 'handshake', kind: 'alice-auth' },
  { id: 'e-admin', from: 'admin', to: 'dispatcher', kind: 'admin-dispatch' },
  { id: 'e-bob', from: 'bob', to: 'hold', kind: 'bob-hold' },
  { id: 'e-handshake-auth', from: 'handshake', to: 'auth', kind: 'handshake-auth' },
  { id: 'e-dispatcher-rls', from: 'dispatcher', to: 'rls', kind: 'dispatcher-rls' },
  { id: 'e-hold-realtime', from: 'hold', to: 'realtime', kind: 'hold-realtime' },
  { id: 'e-canary-realtime', from: 'canary', to: 'realtime', kind: 'canary-realtime' },
  { id: 'e-verdict-rls', from: 'verdict', to: 'rls', kind: 'verdict-rls' },
  { id: 'e-chaos-rls', from: 'chaos', to: 'rls', kind: 'chaos-rls' },
  { id: 'chain-2', from: 'handshake', to: 'dispatcher', kind: 'chain-2' },
  { id: 'chain-3', from: 'dispatcher', to: 'hold', kind: 'chain-3' },
  { id: 'chain-4', from: 'hold', to: 'canary', kind: 'chain-4' },
  { id: 'chain-5', from: 'canary', to: 'verdict', kind: 'chain-5' },
]

const STEP_FOR_KIND: Record<string, number> = {
  'alice-auth': 0,
  'handshake-auth': 1,
  'admin-dispatch': 2,
  'dispatcher-rls': 2,
  'bob-hold': 3,
  'hold-realtime': 3,
  'canary-realtime': 4,
  'verdict-rls': 5,
  'chain-2': 2,
  'chain-3': 3,
  'chain-4': 4,
  'chain-5': 5,
}

const STEP_NODE: Record<number, string> = {
  1: 'handshake',
  2: 'dispatcher',
  3: 'hold',
  4: 'canary',
  5: 'verdict',
}

const STEP_COPY: Record<number, (latency: number) => string> = {
  1: (ms) =>
    `Step 1 — Handshake: The frontend opens a session with the FastAPI controller (:8000) and Supabase verifies the user's JWT identity (${ms} ms).`,
  2: (ms) =>
    `Step 2 — Revocation Dispatched: Controller updated Alice's project_members.status to 'revoked' in Supabase PostgreSQL (${ms} ms).`,
  3: () =>
    'Step 3 — Cutoff Hold: The controller holds the observation window and checks that Realtime WebSocket teardown completes inside the cutoff.',
  4: () =>
    'Step 4 — Canary Probe: A post-cutoff canary message is written, and the target socket is observed for any leak.',
  5: () =>
    'Step 5 — Verdict: The controller compares REST and Realtime evidence, then stamps PASS or FAIL on the run.',
}

function stepFromState(state: string): number | null {
  const value = state.toUpperCase()
  if (/VERDICT|COMPLETE|FINISH/.test(value)) return 5
  if (/CANARY|PROBE|OBSERV/.test(value)) return 4
  if (/HOLD|CUTOFF|WINDOW|REVOKED/.test(value)) return 3
  if (/REVOC|DISPATCH|COMMIT/.test(value)) return 2
  if (/HANDSHAKE|INIT|QUEUED|AUTH|RUNNING/.test(value)) return 1
  return null
}

function clockStamp(value?: string): string {
  const date = value ? new Date(value) : new Date()
  if (Number.isNaN(date.getTime())) return '--:--:--.---'
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  const ss = String(date.getSeconds()).padStart(2, '0')
  const ms = String(date.getMilliseconds()).padStart(3, '0')
  return `${hh}:${mm}:${ss}.${ms}`
}

function logLine(packet: PacketFrame): string {
  const status = packet.status_code
    ? `[${packet.status_code} ${packet.status_code === 403 ? 'BLOCKED' : packet.status_code >= 400 ? 'DENIED' : 'OK'}]`
    : '[SOCKET]'
  const latency =
    packet.latency_ms !== null && packet.latency_ms !== undefined
      ? ` (${Math.round(packet.latency_ms)} ms)`
      : ''
  return `[${clockStamp(packet.created_at)}] [WS] ${status} ${packet.channel} · ${packet.summary}${latency}`
}

interface EdgeRuntime {
  def: EdgeDef
  curve: THREE.QuadraticBezierCurve3
  material: THREE.MeshBasicMaterial
  packets: Array<{ mesh: THREE.Mesh; material: THREE.MeshBasicMaterial; offset: number }>
  active: boolean
  flashing: boolean
}

interface NodeRuntime {
  id: string
  mesh: THREE.Mesh
  material: THREE.MeshBasicMaterial
  halo: THREE.Mesh
  haloMaterial: THREE.MeshBasicMaterial
  status: 'default' | 'active' | 'healthy' | 'danger'
}

interface SceneRuntime {
  edges: EdgeRuntime[]
  nodes: Record<string, NodeRuntime>
  nodeList: NodeRuntime[]
  colors: { node: number; edge: number; pulse: number }
  camera: THREE.PerspectiveCamera
  group: THREE.Group
  pointer: { x: number; y: number; tx: number; ty: number }
}

const EMERALD = 0x10b981
const CRIMSON = 0xef4444
const AMBER = 0xf59e0b
const INDIGO = 0x6366f1
const VIOLET = 0x8b5cf6
const TEAL = 0x0d9488
const SKY = 0x0284c7

const NODE_BASE_COLOR: Record<string, number> = {
  alice: AMBER,
  bob: EMERALD,
  handshake: INDIGO,
  dispatcher: INDIGO,
  hold: INDIGO,
  canary: INDIGO,
  verdict: INDIGO,
  auth: VIOLET,
  rls: TEAL,
  realtime: SKY,
}

const NODE_SWATCH: Record<string, string> = {
  alice: '#F59E0B',
  bob: '#10B981',
  admin: '#A1A1AA',
  handshake: '#6366F1',
  dispatcher: '#6366F1',
  hold: '#6366F1',
  canary: '#6366F1',
  verdict: '#6366F1',
  auth: '#8B5CF6',
  rls: '#0D9488',
  realtime: '#0284C7',
  chaos: '#A1A1AA',
}

const EDGE_PRIMARY: Record<string, string> = {
  'alice-auth': 'alice',
  'admin-dispatch': 'dispatcher',
  'bob-hold': 'bob',
  'handshake-auth': 'auth',
  'dispatcher-rls': 'rls',
  'hold-realtime': 'realtime',
  'canary-realtime': 'realtime',
  'verdict-rls': 'rls',
  'chaos-rls': 'rls',
  'chain-2': 'dispatcher',
  'chain-3': 'hold',
  'chain-4': 'canary',
  'chain-5': 'verdict',
}

const GRAPH_LEGEND: Array<{ id: string; label: string }> = [
  { id: 'alice', label: 'Alice · Target' },
  { id: 'bob', label: 'Bob · Control' },
  { id: 'hold', label: 'FastAPI :8000' },
  { id: 'auth', label: 'Auth JWT' },
  { id: 'rls', label: 'PostgreSQL RLS' },
  { id: 'realtime', label: 'Realtime WS' },
]

function badgeFor(id: string, passed: boolean, failed: boolean): { text: string; tone: 'danger' | 'healthy' } | null {
  if (id === 'alice') {
    if (passed) return { text: '403 BLOCKED', tone: 'danger' }
    if (failed) return { text: 'CANARY LEAKED', tone: 'danger' }
    return null
  }
  if (id === 'bob') return passed || failed ? { text: '200 OK', tone: 'healthy' } : null
  if (id === 'rls') return passed ? { text: '403 BLOCKED', tone: 'healthy' } : null
  if (id === 'realtime') return failed ? { text: 'CANARY LEAKED', tone: 'danger' } : null
  return null
}

export function LiveWorkflowGraph() {
  const { verdict, state, activeExperimentId, packets, activeFrames, health, cloudMode } =
    useTelemetry()
  const { theme } = useTheme()

  const verdictName = verdict?.verdict ?? null
  const passed = verdictName === 'PASS'
  const failed = verdictName === 'FAIL'
  const running = activeExperimentId !== null && !verdictName
  const step = verdictName ? 5 : running ? (stepFromState(state) ?? 2) : null
  const latency = Math.round(health?.cloud.latency_ms ?? 0)
  const chaosActive = cloudMode === 'vulnerable_public_stream' || cloudMode === 'cached_ttl_sim'

  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const containerRef = useRef<HTMLDivElement | null>(null)
  const mountRef = useRef<HTMLDivElement | null>(null)
  const labelRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const runtimeRef = useRef<SceneRuntime | null>(null)
  const hoveredRef = useRef<string | null>(null)

  const isEdgeActive = (kind: string): boolean => {
    if (step === null) return false
    const needed = STEP_FOR_KIND[kind]
    if (needed === undefined) return false
    if (kind === 'bob-hold') return passed || failed || step >= 3
    if (kind === 'canary-realtime') return failed || step >= 4
    if (kind === 'chain-2') return step >= 2
    if (kind === 'chain-3') return step >= 3
    if (kind === 'chain-4') return step >= 4
    if (kind === 'chain-5') return step >= 5
    return step >= Math.max(needed, 1)
  }

  // Build the Three.js scene once per theme.
  useEffect(() => {
    const mount = mountRef.current
    const container = containerRef.current
    if (!mount || !container) return

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 100)
    camera.position.set(0, 0, 6.4)

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setClearColor(0x000000, 0)
    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = '100%'
    renderer.domElement.style.display = 'block'
    mount.appendChild(renderer.domElement)

    const dark = theme === 'dark'
    const colors = {
      node: dark ? 0xf5f5f4 : 0x18181b,
      edge: dark ? 0xa1a1aa : 0x68686e,
      pulse: dark ? 0xfde9ff : 0x18181b,
    }

    const geometries: THREE.BufferGeometry[] = []
    const materials: THREE.Material[] = []

    const group = new THREE.Group()
    scene.add(group)

    const positions = new Map<string, THREE.Vector3>()
    NODE_DEFS.forEach((def) => positions.set(def.id, new THREE.Vector3(...def.pos)))

    const nodes: Record<string, NodeRuntime> = {}
    const nodeList: NodeRuntime[] = []
    const pickMeshes: THREE.Mesh[] = []

    NODE_DEFS.forEach((def) => {
      const pos = positions.get(def.id)
      if (!pos) return

      const geo = new THREE.SphereGeometry(0.13, 18, 18)
      const mat = new THREE.MeshBasicMaterial({ color: colors.node, transparent: true, opacity: 0.95 })
      const mesh = new THREE.Mesh(geo, mat)
      mesh.position.copy(pos)
      mesh.userData.nodeId = def.id
      group.add(mesh)
      pickMeshes.push(mesh)
      geometries.push(geo)
      materials.push(mat)

      const haloGeo = new THREE.SphereGeometry(0.23, 14, 14)
      const haloMat = new THREE.MeshBasicMaterial({
        color: colors.node,
        wireframe: true,
        transparent: true,
        opacity: 0.28,
      })
      const halo = new THREE.Mesh(haloGeo, haloMat)
      halo.position.copy(pos)
      group.add(halo)
      geometries.push(haloGeo)
      materials.push(haloMat)

      const runtime: NodeRuntime = {
        id: def.id,
        mesh,
        material: mat,
        halo,
        haloMaterial: haloMat,
        status: 'default',
      }
      nodes[def.id] = runtime
      nodeList.push(runtime)
    })

    const edges: EdgeRuntime[] = []
    EDGE_DEFS.forEach((def, index) => {
      const start = positions.get(def.from)
      const end = positions.get(def.to)
      if (!start || !end) return

      const mid = start.clone().add(end).multiplyScalar(0.5)
      const dx = Math.abs(end.x - start.x)
      const dy = Math.abs(end.y - start.y)
      if (dx >= dy) {
        mid.y += index % 2 === 0 ? 0.32 : -0.32
      } else {
        mid.x += def.kind === 'chaos-rls' ? 0.9 : 0.36
      }
      mid.z += 0.45

      const curve = new THREE.QuadraticBezierCurve3(start, mid, end)
      const tubeGeo = new THREE.TubeGeometry(curve, 26, 0.013, 5, false)
      const tubeMat = new THREE.MeshBasicMaterial({
        color: colors.edge,
        transparent: true,
        opacity: 0.2,
      })
      group.add(new THREE.Mesh(tubeGeo, tubeMat))
      geometries.push(tubeGeo)
      materials.push(tubeMat)

      const packetList: EdgeRuntime['packets'] = []
      for (let p = 0; p < 2; p += 1) {
        const pGeo = new THREE.SphereGeometry(0.045, 8, 8)
        const pMat = new THREE.MeshBasicMaterial({ color: colors.pulse, transparent: true, opacity: 1 })
        const mesh = new THREE.Mesh(pGeo, pMat)
        mesh.visible = false
        group.add(mesh)
        geometries.push(pGeo)
        materials.push(pMat)
        packetList.push({ mesh, material: pMat, offset: p * 0.5 + index * 0.07 })
      }

      edges.push({ def, curve, material: tubeMat, packets: packetList, active: false, flashing: false })
    })

    const pointer = { x: 0, y: 0, tx: 0, ty: 0 }
    const onMove = (event: PointerEvent) => {
      const rect = container.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      pointer.tx = ((event.clientX - rect.left) / rect.width - 0.5) * 2
      pointer.ty = ((event.clientY - rect.top) / rect.height - 0.5) * 2
    }
    container.addEventListener('pointermove', onMove)

    // Hover / click inspection with a raycaster.
    const raycaster = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    const pick = (event: PointerEvent): string | null => {
      const rect = renderer.domElement.getBoundingClientRect()
      if (!rect.width || !rect.height) return null
      ndc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
      ndc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(ndc, camera)
      const hits = raycaster.intersectObjects(pickMeshes, false)
      if (!hits.length) return null
      return (hits[0].object.userData.nodeId as string | undefined) ?? null
    }
    const onPointerMove = (event: PointerEvent) => {
      const id = pick(event)
      if (id !== hoveredRef.current) {
        hoveredRef.current = id
        setHoveredId(id)
        renderer.domElement.style.cursor = id ? 'pointer' : 'grab'
      }
    }
    const onPointerLeave = () => {
      if (hoveredRef.current !== null) {
        hoveredRef.current = null
        setHoveredId(null)
      }
    }
    const onClick = (event: MouseEvent) => {
      const id = pick(event as unknown as PointerEvent)
      if (id) setSelectedId(id)
    }
    renderer.domElement.addEventListener('pointermove', onPointerMove)
    renderer.domElement.addEventListener('pointerleave', onPointerLeave)
    renderer.domElement.addEventListener('click', onClick)

    const projected = new THREE.Vector3()
    const updateLabels = () => {
      const width = container.clientWidth || 1
      const height = container.clientHeight || 1
      camera.lookAt(0, 0, 0)
      camera.updateMatrixWorld()
      group.updateMatrixWorld(true)
      NODE_DEFS.forEach((def) => {
        const el = labelRefs.current[def.id]
        if (!el) return
        projected.set(def.pos[0], def.pos[1], def.pos[2])
        group.localToWorld(projected)
        projected.project(camera)
        const x = (projected.x * 0.5 + 0.5) * width
        const y = (-projected.y * 0.5 + 0.5) * height
        el.style.transform = `translate(-50%, -100%) translate(${x}px, ${y - 22}px)`
      })
    }

    const resize = () => {
      const width = container.clientWidth || 1
      const height = container.clientHeight || 1
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      const halfWidth = 4.75
      const fovRad = (camera.fov * Math.PI) / 180
      const fitDistance = halfWidth / (Math.tan(fovRad / 2) * Math.max(camera.aspect, 0.8))
      camera.position.z = Math.min(9, Math.max(5.4, fitDistance))
      camera.updateProjectionMatrix()
      updateLabels()
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(container)

    const runtime: SceneRuntime = { edges, nodes, nodeList, colors, camera, group, pointer }
    runtimeRef.current = runtime

    const clock = new THREE.Clock()
    let frame = 0
    const render = () => {
      const elapsed = clock.getElapsedTime()
      pointer.x += (pointer.tx - pointer.x) * 0.06
      pointer.y += (pointer.ty - pointer.y) * 0.05

      group.rotation.y = pointer.x * 0.12
      group.rotation.x = pointer.y * 0.05
      camera.lookAt(0, 0, 0)

      updateLabels()

      nodeList.forEach((node, index) => {
        const hovered = hoveredRef.current === node.id
        const targetScale = hovered ? 1.45 : 1
        node.mesh.scale.setScalar(node.mesh.scale.x + (targetScale - node.mesh.scale.x) * 0.18)
        const pulse = 0.72 + Math.sin(elapsed * 2.4 + index) * 0.28
        if (node.status === 'danger') {
          const flash = 0.65 + Math.abs(Math.sin(elapsed * 6.5)) * 0.35
          node.halo.scale.setScalar(1.15 + flash * 0.55)
          node.haloMaterial.opacity = flash
        } else if (node.status === 'healthy' || node.status === 'active') {
          node.halo.scale.setScalar(1.05 + pulse * 0.2)
          node.haloMaterial.opacity = 0.35 + pulse * 0.3
        } else {
          node.halo.scale.setScalar(1 + pulse * 0.06)
          node.haloMaterial.opacity = 0.18 + pulse * 0.12
        }
        node.mesh.rotation.y = elapsed * 0.3
      })

      edges.forEach((edge) => {
        const flash =
          edge.flashing && edge.active ? 0.55 + Math.abs(Math.sin(elapsed * 7)) * 0.45 : 1
        edge.material.opacity = edge.active ? 0.85 * flash : 0.2
        edge.packets.forEach((packet) => {
          if (!edge.active) {
            packet.mesh.visible = false
            return
          }
          const t = (elapsed * 0.42 + packet.offset) % 1
          edge.curve.getPoint(t, packet.mesh.position)
          packet.mesh.visible = true
          const scale = edge.flashing ? 0.9 + Math.abs(Math.sin(elapsed * 9 + packet.offset * 8)) * 1.3 : 1
          packet.mesh.scale.setScalar(scale)
          packet.material.opacity = flash
        })
      })

      renderer.render(scene, camera)
      frame = requestAnimationFrame(render)
    }
    frame = requestAnimationFrame(render)

    return () => {
      cancelAnimationFrame(frame)
      runtimeRef.current = null
      observer.disconnect()
      container.removeEventListener('pointermove', onMove)
      renderer.domElement.removeEventListener('pointermove', onPointerMove)
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave)
      renderer.domElement.removeEventListener('click', onClick)
      geometries.forEach((geo) => geo.dispose())
      materials.forEach((mat) => mat.dispose())
      renderer.dispose()
      if (renderer.domElement.parentNode === mount) mount.removeChild(renderer.domElement)
    }
  }, [theme])

  // Sync scene colors and active state with live telemetry.
  useEffect(() => {
    const runtime = runtimeRef.current
    if (!runtime) return

    const finalColor: Record<string, number> = {}

    runtime.nodeList.forEach((node, index) => {
      const id = NODE_DEFS[index].id
      let status: NodeRuntime['status'] = 'default'
      if (id === 'alice' && (passed || failed)) status = 'danger'
      else if (id === 'bob' && (passed || failed)) status = 'healthy'
      else if (id === 'rls' && passed) status = 'healthy'
      else if (id === 'realtime' && failed) status = 'danger'
      else if (id === 'auth' && failed) status = 'danger'
      else if (step !== null && STEP_NODE[step] === id) status = 'active'
      else if (kindActiveNode(id)) status = 'active'

      node.status = status
      let base: number
      if (id === 'alice') base = passed || failed ? CRIMSON : AMBER
      else if (id === 'chaos') base = chaosActive ? AMBER : runtime.colors.node
      else base = NODE_BASE_COLOR[id] ?? runtime.colors.node
      const color = status === 'danger' ? CRIMSON : base
      finalColor[id] = color
      node.material.color.setHex(color)
      node.haloMaterial.color.setHex(color)
    })

    runtime.edges.forEach((edge) => {
      const kind = edge.def.kind
      const chaos = kind === 'chaos-rls'
      const active = isEdgeActive(kind)
      const primary = EDGE_PRIMARY[kind] ?? edge.def.to
      let color = finalColor[primary] ?? runtime.colors.edge
      let opacity = active ? 0.95 : 0.18
      let packetsVisible = active

      if (chaos && chaosActive) {
        color = AMBER
        opacity = 0.85
        packetsVisible = false
      }

      if (active && (kind === 'alice-auth' || kind === 'canary-realtime')) {
        color = passed && kind === 'alice-auth' ? CRIMSON : finalColor[primary] ?? color
      }

      edge.active = packetsVisible
      edge.flashing = failed && (kind === 'alice-auth' || kind === 'canary-realtime')
      edge.material.color.setHex(color)
      edge.material.opacity = opacity
      edge.packets.forEach((packet) => {
        packet.material.color.setHex(color)
        packet.mesh.visible = packetsVisible
      })
    })

    function kindActiveNode(id: string): boolean {
      if (step === null) return false
      if (id === 'handshake') return step >= 1
      if (id === 'dispatcher') return step >= 2
      if (id === 'hold') return step >= 3
      if (id === 'canary') return step >= 4
      if (id === 'verdict') return step >= 5
      if (id === 'alice') return step >= 1
      if (id === 'admin') return step >= 2
      if (id === 'bob') return passed || failed || step >= 3
      if (id === 'auth') return step >= 1
      if (id === 'rls') return step >= 2
      if (id === 'realtime') return step >= 3
      if (id === 'chaos') return chaosActive
      return false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, passed, failed, running, chaosActive, theme, activeExperimentId, verdictName])

  const explanation =
    step === null
      ? verdictName
        ? 'Waiting for the next experiment.'
        : 'Idle — Launch an experiment to watch a request move from handshake to revocation, cutoff hold, canary probe and verdict.'
      : step === 5 && passed
        ? `Step 5 — Verdict: Revocation enforced. REST reads return 403 and the Realtime stream delivers no canary (${latency} ms cloud).`
        : step === 5 && failed
          ? 'Step 5 — Verdict: Leak detected. A post-cutoff canary reached the target socket.'
          : STEP_COPY[step](latency)

  const recentLogs = activeFrames
    .filter((frame) => frame.event_type === 'packet_log' && frame.packet)
    .map((frame) => frame.packet as PacketFrame)
    .slice(-6)
    .map((packet) => ({
      key: `${packet.created_at}-${packet.channel}-${packet.summary}`,
      line: logLine(packet),
      danger:
        packet.status_code === 403 ||
        (Boolean(packet.payload_preview) && /CANARY/i.test(packet.payload_preview)),
    }))

  const fallbackLog = recentLogs.length
    ? recentLogs
    : [
        {
          key: 'idle',
          line: failed
            ? `[${clockStamp()}] [WS] [CANARY LEAKED] Realtime WS · post-cutoff delivery observed`
            : passed
              ? `[${clockStamp()}] [WS] [403 BLOCKED] PostgreSQL RLS · revocation enforced at the cloud edge`
              : `[${clockStamp()}] [WS] [IDLE] Waiting for telemetry on /ws/admin/telemetry`,
          danger: failed,
        },
      ]

  const inspectedId = hoveredId ?? selectedId
  const inspectedNode = inspectedId ? NODE_BY_ID.get(inspectedId) : null
  const inspectedInfo = useMemo(() => {
    if (!inspectedNode) return null
    const latest = packets[0]
    const base = health?.cloud.latency_ms ?? 0
    const offset = inspectedNode.id === 'rls' ? 2 : inspectedNode.id === 'realtime' ? 4 : 1
    return {
      label: inspectedNode.label,
      sub: inspectedNode.sub,
      latency: Math.round(base + offset),
      payload:
        latest?.payload_preview || latest?.summary || 'No active payload. Awaiting telemetry.',
    }
  }, [inspectedNode, packets, health])

  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-structural)] px-5 py-4">
        <div>
          <p className="flex items-center gap-2 font-mono text-[11px] font-medium uppercase leading-none tracking-[0.72px] text-[var(--text-secondary)]">
            <Activity size={11} /> Live architecture &amp; telemetry workflow
          </p>
          <h2 className="mt-2 text-[20px] font-medium leading-none tracking-[-0.4px] text-[var(--text-primary)]">
            Node Workflow Graph
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] font-medium uppercase leading-none tracking-[0.72px]">
          <span className="flex items-center gap-1.5 rounded-[6px] border border-[var(--border-structural)] px-2.5 py-1.5 text-[var(--text-secondary)]">
            <MonitorSmartphone size={10} /> Frontend
          </span>
          <span className="flex items-center gap-1.5 rounded-[6px] border border-[var(--border-structural)] px-2.5 py-1.5 text-[var(--text-secondary)]">
            <Cpu size={10} /> FastAPI :8000
          </span>
          <span className="flex items-center gap-1.5 rounded-[6px] border border-[var(--border-structural)] px-2.5 py-1.5 text-[var(--text-secondary)]">
            <Cloud size={10} /> Supabase Cloud
          </span>
          <span
            className={cn(
              'flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1.5',
              failed
                ? 'border-[#EF4444]/60 bg-[#EF4444]/10 text-[#EF4444]'
                : passed
                  ? 'border-[#10B981]/60 bg-[#10B981]/10 text-[#10B981]'
                  : 'border-[var(--border-structural)] text-[var(--text-secondary)]',
            )}
          >
            <RadioTower size={10} />
            {failed
              ? 'CANARY LEAKED'
              : passed
                ? '403 BLOCKED'
                : running
                  ? `STEP ${step ?? 1} · ${state.replaceAll('_', ' ')}`
                  : 'IDLE'}
          </span>
        </div>
      </div>

      <div
        ref={containerRef}
        className="relative h-[440px] w-full overflow-hidden border-b border-[var(--border-structural)] sm:h-[480px]"
      >
        <div ref={mountRef} className="absolute inset-0" />
        {NODE_DEFS.map((node) => {
          const badge = badgeFor(node.id, passed, failed)
          const swatch =
            node.id === 'alice'
              ? passed || failed
                ? '#EF4444'
                : '#F59E0B'
              : node.id === 'chaos' && chaosActive
                ? '#F59E0B'
                : NODE_SWATCH[node.id] ?? '#A1A1AA'
          return (
            <div
              key={node.id}
              ref={(el) => {
                labelRefs.current[node.id] = el
              }}
              className="pointer-events-none absolute left-0 top-0 z-10 whitespace-nowrap text-center will-change-transform"
            >
              <p className="flex items-center justify-center gap-1.5 text-[11px] font-medium leading-none text-[var(--text-primary)]">
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: swatch }} />
                {node.label}
              </p>
              <p className="mt-1 font-mono text-[8px] font-medium uppercase tracking-[0.12em] text-[var(--text-secondary)]">
                {node.sub}
              </p>
              {badge && (
                <span
                  className={cn(
                    'mt-1 inline-flex rounded-[4px] border px-1.5 py-0.5 font-mono text-[8px] font-medium uppercase tracking-[0.1em]',
                    badge.tone === 'danger'
                      ? 'border-[#EF4444]/60 bg-[#EF4444]/10 text-[#EF4444]'
                      : 'border-[#10B981]/60 bg-[#10B981]/10 text-[#10B981]',
                  )}
                >
                  {badge.text}
                </span>
              )}
            </div>
          )
        })}

        {inspectedInfo && (
          <div className="pointer-events-none absolute right-3 top-3 z-20 w-[236px] rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/92 p-3 backdrop-blur-sm">
            <p className="font-mono text-[9px] font-medium uppercase tracking-[0.12em] text-[var(--text-secondary)]">
              Node inspector
            </p>
            <p className="mt-1.5 text-[13px] font-medium leading-tight text-[var(--text-primary)]">
              {inspectedInfo.label}
            </p>
            <p className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-[var(--text-secondary)]">
              {inspectedInfo.sub}
            </p>
            <p className="mt-2 font-mono text-[11px] text-[var(--text-primary)]">
              LATENCY · {inspectedInfo.latency} ms
            </p>
            <p className="mt-1.5 break-all font-mono text-[9px] leading-4 text-[var(--text-secondary)]">
              {inspectedInfo.payload.slice(0, 140)}
            </p>
          </div>
        )}

        <div className="pointer-events-none absolute left-4 top-3 z-20 font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--text-secondary)]">
          Hover or click a node to inspect latency and payload
        </div>

        <div className="absolute inset-x-0 bottom-2 z-20 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 px-4">
          {GRAPH_LEGEND.map((item) => {
            const color =
              item.id === 'alice'
                ? passed || failed
                  ? '#EF4444'
                  : '#F59E0B'
                : NODE_SWATCH[item.id] ?? '#A1A1AA'
            return (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => {
                  hoveredRef.current = item.id
                  setHoveredId(item.id)
                }}
                onMouseLeave={() => {
                  hoveredRef.current = null
                  setHoveredId(null)
                }}
                onClick={() => setSelectedId(item.id)}
                className="mesh-legend-item inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 px-2 py-1 font-mono text-[9px] font-medium uppercase leading-none tracking-[0.08em] text-[var(--text-secondary)] backdrop-blur-sm hover:border-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
                {item.label}
              </button>
            )
          })}
        </div>
      </div>

      <div className="grid gap-0 lg:grid-cols-[1.15fr_1fr]">
        <div className="border-b border-[var(--border-structural)] p-5 lg:border-b-0 lg:border-r">
          <p className="font-mono text-[11px] font-medium uppercase leading-none tracking-[0.72px] text-[var(--text-secondary)]">
            Live step explanation
          </p>
          <p className="mt-3 text-[14px] leading-[1.6] text-[var(--text-primary)]">{explanation}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {[1, 2, 3, 4, 5].map((item) => (
              <span
                key={item}
                className={cn(
                  'flex h-7 w-7 items-center justify-center rounded-[6px] border font-mono text-[11px] font-medium',
                  step === item
                    ? 'border-[var(--text-primary)] bg-[var(--text-primary)] text-[var(--bg-canvas)]'
                    : 'border-[var(--border-structural)] text-[var(--text-secondary)]',
                )}
              >
                {item}
              </span>
            ))}
          </div>
        </div>

        <div className="p-5" data-lenis-prevent>
          <div className="flex items-center justify-between gap-2">
            <p className="font-mono text-[11px] font-medium uppercase leading-none tracking-[0.72px] text-[var(--text-secondary)]">
              Telemetry execution log
            </p>
            <span className="font-mono text-[11px] font-medium uppercase leading-none tracking-[0.72px] text-[var(--text-secondary)]">
              {packets.length} packets
            </span>
          </div>
          <div className="mt-3 space-y-1.5 font-mono text-[11px] leading-[1.55]">
            {fallbackLog.map((entry) => (
              <p
                key={entry.key}
                className={cn('break-words', entry.danger ? 'text-[#EF4444]' : 'text-[var(--text-primary)]')}
              >
                {entry.line}
              </p>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
