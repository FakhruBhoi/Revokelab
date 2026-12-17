import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { useTelemetry } from '../../context/TelemetryContext'
import { useTheme } from '../../context/ThemeContext'
import { gsap } from '../../lib/smoothScroll'
import { cn } from '../../lib/utils'

const AMBER = 0xf59e0b
const CRIMSON = 0xef4444
const EMERALD = 0x10b981
const INDIGO = 0x6366f1
const VIOLET = 0x8b5cf6
const TEAL = 0x0d9488
const SKY = 0x0284c7

type LabelAlign = 'left' | 'right' | 'center'

interface NodeDef {
  id: string
  label: string
  pos: [number, number, number]
  align: LabelAlign
}

const NODE_DEFS: NodeDef[] = [
  { id: 'alice', label: 'Alice · Target', pos: [-3.9, 1.55, 0], align: 'right' },
  { id: 'bob', label: 'Bob · Control', pos: [-3.9, -1.55, 0], align: 'right' },
  { id: 'fastapi', label: 'FastAPI :8000', pos: [0, 0, 0], align: 'center' },
  { id: 'auth', label: 'Auth JWT', pos: [3.9, 1.55, 0], align: 'left' },
  { id: 'rls', label: 'PostgreSQL RLS', pos: [3.9, 0, 0], align: 'left' },
  { id: 'realtime', label: 'Realtime WS', pos: [3.9, -1.55, 0], align: 'left' },
]

const EDGE_DEFS: Array<[string, string]> = [
  ['alice', 'fastapi'],
  ['bob', 'fastapi'],
  ['fastapi', 'auth'],
  ['fastapi', 'rls'],
  ['fastapi', 'realtime'],
]

const LEGEND: Array<{ id: string; label: string }> = [
  { id: 'alice', label: 'Alice · Target' },
  { id: 'bob', label: 'Bob · Control' },
  { id: 'fastapi', label: 'FastAPI :8000' },
  { id: 'auth', label: 'Auth JWT' },
  { id: 'rls', label: 'PostgreSQL RLS' },
  { id: 'realtime', label: 'Realtime WS' },
]

interface HeroMeshGraphProps {
  className?: string
}

/**
 * Landing-page Three.js node mesh with functional color coding.
 * Camera depth and group rotation are driven by a GSAP ScrollTrigger proxy;
 * pointer movement adds a parallax tilt. Every node is labelled with a pinned
 * HTML badge projected from its world position.
 */
export function HeroMeshGraph({ className }: HeroMeshGraphProps) {
  const mountRef = useRef<HTMLDivElement | null>(null)
  const labelRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const highlightRef = useRef<string | null>(null)
  const [legendHover, setLegendHover] = useState<string | null>(null)
  const { theme } = useTheme()
  const { verdict } = useTelemetry()

  const passed = verdict?.verdict === 'PASS'
  const failed = verdict?.verdict === 'FAIL'
  const aliceState = passed ? 'revoked' : failed ? 'leak' : 'active'
  const aliceHex = aliceState === 'active' ? '#F59E0B' : '#EF4444'

  const swatch = (id: string): string => {
    if (id === 'alice') return aliceHex
    if (id === 'bob') return '#10B981'
    if (id === 'fastapi') return '#6366F1'
    if (id === 'auth') return '#8B5CF6'
    if (id === 'rls') return '#0D9488'
    if (id === 'realtime') return '#0284C7'
    return 'var(--text-secondary)'
  }

  const labelText = (id: string): { title: string; badge?: string } => {
    if (id === 'alice') {
      return passed
        ? { title: 'Alice · Target', badge: '403 BLOCKED' }
        : failed
          ? { title: 'Alice · Target', badge: 'LEAK OBSERVED' }
          : { title: 'Alice · Target', badge: 'ACTIVE' }
    }
    if (id === 'bob') return { title: 'Bob · Control', badge: '200 OK' }
    if (id === 'fastapi') return { title: 'FastAPI :8000', badge: 'CONTROLLER' }
    if (id === 'auth') return { title: 'Auth JWT', badge: 'IDENTITY' }
    if (id === 'rls') return { title: 'PostgreSQL RLS', badge: 'POLICY' }
    if (id === 'realtime') return { title: 'Realtime WS', badge: 'STREAM' }
    return { title: id }
  }

  useEffect(() => {
    const mount = mountRef.current
    if (!mount) return

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100)
    camera.position.set(0, 0, 9)

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setClearColor(0x000000, 0)
    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = '100%'
    renderer.domElement.style.display = 'block'
    mount.appendChild(renderer.domElement)

    const dark = theme === 'dark'
    const edgeBase = dark ? 0x52525b : 0x9ca3af

    const geometries: THREE.BufferGeometry[] = []
    const materials: THREE.Material[] = []

    const group = new THREE.Group()
    scene.add(group)

    const nodePositions = new Map<string, THREE.Vector3>()
    const nodeMeshes: THREE.Mesh[] = []
    const nodeCores: THREE.Mesh[] = []

    const colorFor = (id: string): number => {
      if (id === 'alice') return passed || failed ? CRIMSON : AMBER
      if (id === 'bob') return EMERALD
      if (id === 'fastapi') return INDIGO
      if (id === 'auth') return VIOLET
      if (id === 'rls') return TEAL
      if (id === 'realtime') return SKY
      return edgeBase
    }

    NODE_DEFS.forEach((def) => {
      const pos = new THREE.Vector3(...def.pos)
      nodePositions.set(def.id, pos)
      const color = colorFor(def.id)

      const geo = new THREE.IcosahedronGeometry(0.36, 1)
      const mat = new THREE.MeshBasicMaterial({
        color,
        wireframe: true,
        transparent: true,
        opacity: 0.9,
      })
      const mesh = new THREE.Mesh(geo, mat)
      mesh.position.copy(pos)
      mesh.userData.nodeId = def.id
      group.add(mesh)
      nodeMeshes.push(mesh)
      geometries.push(geo)
      materials.push(mat)

      const coreGeo = new THREE.SphereGeometry(0.095, 14, 14)
      const coreMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 })
      const core = new THREE.Mesh(coreGeo, coreMat)
      core.position.copy(pos)
      core.userData.nodeId = def.id
      group.add(core)
      nodeCores.push(core)
      geometries.push(coreGeo)
      materials.push(coreMat)
    })

    const arcs: Array<{
      curve: THREE.QuadraticBezierCurve3
      pulse: THREE.Mesh
      offset: number
      color: number
    }> = []

    EDGE_DEFS.forEach(([from, to], index) => {
      const start = nodePositions.get(from)
      const end = nodePositions.get(to)
      if (!start || !end) return

      // Color each arc by its client / downstream endpoint status.
      const color = colorFor(from === 'fastapi' ? to : from)

      const mid = start.clone().add(end).multiplyScalar(0.5)
      const vertical = index < 2
      mid.y += vertical ? (index % 2 === 0 ? 0.6 : -0.6) : 0.55
      mid.z += 0.75

      const curve = new THREE.QuadraticBezierCurve3(start, mid, end)
      const tubeGeo = new THREE.TubeGeometry(curve, 28, 0.02, 5, false)
      const tubeMat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.5,
      })
      const tube = new THREE.Mesh(tubeGeo, tubeMat)
      group.add(tube)
      geometries.push(tubeGeo)
      materials.push(tubeMat)

      const pGeo = new THREE.SphereGeometry(0.07, 10, 10)
      const pMat = new THREE.MeshBasicMaterial({ color })
      const pulse = new THREE.Mesh(pGeo, pMat)
      group.add(pulse)
      geometries.push(pGeo)
      materials.push(pMat)

      arcs.push({ curve, pulse, offset: index / EDGE_DEFS.length, color })
    })

    const pointer = { x: 0, y: 0, tx: 0, ty: 0 }
    const onMove = (event: PointerEvent) => {
      const rect = mount.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      pointer.tx = ((event.clientX - rect.left) / rect.width - 0.5) * 2
      pointer.ty = ((event.clientY - rect.top) / rect.height - 0.5) * 2
    }
    mount.addEventListener('pointermove', onMove)

    const projected = new THREE.Vector3()
    const positionLabels = () => {
      const width = mount.clientWidth || 1
      const height = mount.clientHeight || 1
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
        if (def.align === 'right') {
          el.style.transform = `translate(0, -50%) translate(${x + 44}px, ${y}px)`
        } else if (def.align === 'left') {
          el.style.transform = `translate(-100%, -50%) translate(${x - 44}px, ${y}px)`
        } else {
          el.style.transform = `translate(-50%, 0) translate(${x}px, ${y + 36}px)`
        }
      })
    }

    const resize = () => {
      const width = mount.clientWidth || 1
      const height = mount.clientHeight || 1
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      positionLabels()
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(mount)

    const proxy = { progress: 0 }
    const ctx = gsap.context(() => {
      gsap.to(proxy, {
        progress: 1,
        ease: 'none',
        scrollTrigger: {
          trigger: mount,
          start: 'top bottom',
          end: 'bottom top',
          scrub: 1,
        },
      })
    })

    const clock = new THREE.Clock()
    let frame = 0
    const render = () => {
      const elapsed = clock.getElapsedTime()
      const progress = proxy.progress

      pointer.x += (pointer.tx - pointer.x) * 0.06
      pointer.y += (pointer.ty - pointer.y) * 0.06

      camera.position.z = 9 - progress * 3.4
      camera.position.y = progress * 1.25 + pointer.y * 0.32
      camera.position.x = pointer.x * 0.55
      camera.lookAt(0, 0, 0)
      camera.updateMatrixWorld()
      group.updateMatrixWorld(true)

      group.rotation.y = progress * 0.8 + pointer.x * 0.16
      group.rotation.x = pointer.y * 0.07

      const highlighted = highlightRef.current

      NODE_DEFS.forEach((def, index) => {
        const mesh = nodeMeshes[index]
        const core = nodeCores[index]
        if (!mesh || !core) return
        mesh.rotation.y = elapsed * 0.25 + index
        mesh.rotation.x = elapsed * 0.18
        const active = highlighted === def.id
        const targetScale = active ? 1.45 : highlighted ? 0.9 : 1
        const current = mesh.scale.x
        const next = current + (targetScale - current) * 0.18
        mesh.scale.setScalar(next)
        core.scale.setScalar(next)
      })

      positionLabels()

      arcs.forEach((arc) => {
        const t = (elapsed * 0.2 + arc.offset) % 1
        arc.curve.getPoint(t, arc.pulse.position)
        const scale = 0.8 + Math.sin(elapsed * 4 + arc.offset * 6) * 0.2
        arc.pulse.scale.setScalar(scale)
      })

      renderer.render(scene, camera)
      frame = requestAnimationFrame(render)
    }
    frame = requestAnimationFrame(render)

    return () => {
      cancelAnimationFrame(frame)
      ctx.revert()
      observer.disconnect()
      mount.removeEventListener('pointermove', onMove)
      geometries.forEach((geo) => geo.dispose())
      materials.forEach((mat) => mat.dispose())
      renderer.dispose()
      if (renderer.domElement.parentNode === mount) mount.removeChild(renderer.domElement)
    }
  }, [theme, passed, failed])

  return (
    <div className={cn('relative overflow-hidden', className)}>
      <div ref={mountRef} className="absolute inset-0" aria-hidden="true" />

      {/* Pinned on-node labels projected from 3D world positions. */}
      <div className="pointer-events-none absolute inset-0 z-10">
        {NODE_DEFS.map((node) => {
          const text = labelText(node.id)
          return (
            <div
              key={node.id}
              ref={(el) => {
                labelRefs.current[node.id] = el
              }}
              className="absolute left-0 top-0 flex items-center gap-1.5 whitespace-nowrap will-change-transform"
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: swatch(node.id) }}
              />
              <span className="text-[11px] font-medium leading-none text-[var(--text-primary)]">
                {text.title}
              </span>
              {text.badge && (
                <span
                  className="rounded-[4px] border px-1.5 py-0.5 font-mono text-[8px] font-medium uppercase leading-none tracking-[0.08em]"
                  style={{
                    color: swatch(node.id),
                    borderColor: `color-mix(in srgb, ${swatch(node.id)} 45%, transparent)`,
                    backgroundColor: `color-mix(in srgb, ${swatch(node.id)} 10%, transparent)`,
                  }}
                >
                  {text.badge}
                </span>
              )}
            </div>
          )
        })}
      </div>

      {/* Interactive legend strip. */}
      <div className="absolute inset-x-0 bottom-2 z-20 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 px-4">
        {LEGEND.map((item) => (
          <button
            key={item.id}
            type="button"
            onMouseEnter={() => {
              highlightRef.current = item.id
              setLegendHover(item.id)
            }}
            onMouseLeave={() => {
              highlightRef.current = null
              setLegendHover(null)
            }}
            onFocus={() => {
              highlightRef.current = item.id
              setLegendHover(item.id)
            }}
            onBlur={() => {
              highlightRef.current = null
              setLegendHover(null)
            }}
            className={cn(
              'mesh-legend-item inline-flex items-center gap-1.5 rounded-full border px-2 py-1 font-mono text-[9px] font-medium uppercase leading-none tracking-[0.08em]',
              legendHover === item.id
                ? 'border-[var(--text-secondary)] text-[var(--text-primary)]'
                : 'border-[var(--border-subtle)] text-[var(--text-secondary)]',
            )}
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: swatch(item.id) }}
            />
            {item.label}
          </button>
        ))}
      </div>
    </div>
  )
}
