import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { useTheme } from '../../context/ThemeContext'

interface TransformStage {
  p: number
  x: number
  y: number
  z: number
  rx: number
  ry: number
  s: number
  cz: number
}

const STAGES: TransformStage[] = [
  { p: 0.0, x: 0.0, y: -1.45, z: -0.4, rx: 1.05, ry: 0.0, s: 1.12, cz: 7.6 },
  { p: 0.17, x: 2.35, y: 0.0, z: 0.0, rx: 0.55, ry: -0.6, s: 1.08, cz: 7.6 },
  { p: 0.35, x: -1.75, y: -0.05, z: 0.0, rx: 0.42, ry: 0.55, s: 1.52, cz: 6.7 },
  { p: 0.55, x: 0.0, y: 0.2, z: -1.2, rx: 1.15, ry: 0.0, s: 1.22, cz: 8.8 },
  { p: 0.76, x: 0.0, y: -0.15, z: 0.0, rx: 0.75, ry: 0.35, s: 1.12, cz: 7.8 },
  { p: 1.0, x: 0.0, y: 0.0, z: 0.0, rx: 0.08, ry: 0.0, s: 1.38, cz: 3.1 },
]

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

function getTargetTransform(progress: number): TransformStage {
  let i = 0
  while (i < STAGES.length - 1 && progress > STAGES[i + 1].p) i++
  const a = STAGES[i]
  const b = STAGES[Math.min(i + 1, STAGES.length - 1)]
  const span = b.p - a.p || 1
  const t = Math.max(0, Math.min(1, (progress - a.p) / span))
  const smoothT = t * t * (3 - 2 * t)

  return {
    p: progress,
    x: lerp(a.x, b.x, smoothT),
    y: lerp(a.y, b.y, smoothT),
    z: lerp(a.z, b.z, smoothT),
    rx: lerp(a.rx, b.rx, smoothT),
    ry: lerp(a.ry, b.ry, smoothT),
    s: lerp(a.s, b.s, smoothT),
    cz: lerp(a.cz, b.cz, smoothT),
  }
}

/**
 * Fixed full-viewport Three.js ribbed helical torus that smoothly orbits,
 * pans, and zooms in sync with page scroll and pointer parallax.
 */
export function HelicalTorusBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const { theme } = useTheme()

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
    } catch {
      return
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(window.innerWidth, window.innerHeight)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(
      45,
      window.innerWidth / window.innerHeight,
      0.1,
      100,
    )
    camera.position.set(0, 0, 7.4)

    const isDark = theme === 'dark'

    const ambientLight = new THREE.AmbientLight(0xffffff, isDark ? 0.22 : 1.45)
    scene.add(ambientLight)

    const keyLight = new THREE.DirectionalLight(0xffffff, isDark ? 1.85 : 0.85)
    keyLight.position.set(4, 6, 5)
    scene.add(keyLight)

    const rimLight = new THREE.DirectionalLight(isDark ? 0xfde9ff : 0xffffff, isDark ? 1.5 : 0.75)
    rimLight.position.set(-5, -3, -4)
    scene.add(rimLight)

    const underLight = new THREE.PointLight(0xffffff, isDark ? 0.7 : 0.45, 18)
    underLight.position.set(0, -4, 3)
    scene.add(underLight)

    // Subtle chromatic accent lights so the obsidian ribs catch gentle indigo, emerald & gold reflections
    const indigoAccent = new THREE.PointLight(0x6366f1, isDark ? 2.1 : 0.75, 24)
    indigoAccent.position.set(-5.5, 3.5, 2.5)
    scene.add(indigoAccent)

    const emeraldAccent = new THREE.PointLight(0x10b981, isDark ? 1.75 : 0.65, 24)
    emeraldAccent.position.set(5.5, -3.0, 2.0)
    scene.add(emeraldAccent)

    const goldAccent = new THREE.PointLight(0xe5a93c, isDark ? 1.1 : 0.4, 20)
    goldAccent.position.set(0, 4.5, -2.5)
    scene.add(goldAccent)

    const torusGroup = new THREE.Group()
    const ribCount = 96
    const majorRadius = 2.55
    const ribGeo = new THREE.BoxGeometry(0.16, 1.55, 0.95)
    const ribMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0x18181d : 0xe4e1da,
      metalness: isDark ? 0.88 : 0.22,
      roughness: isDark ? 0.24 : 0.58,
    })

    for (let i = 0; i < ribCount; i++) {
      const theta = (i / ribCount) * Math.PI * 2
      const rib = new THREE.Mesh(ribGeo, ribMat)
      rib.position.x = Math.cos(theta) * majorRadius
      rib.position.y = Math.sin(theta) * majorRadius
      rib.position.z = Math.sin(theta * 3) * 0.15
      rib.rotation.z = theta
      rib.rotation.x = theta * 2.0
      rib.rotation.y = 0.25
      torusGroup.add(rib)
    }

    scene.add(torusGroup)

    let mouseX = 0
    let mouseY = 0
    const onMouseMove = (e: MouseEvent) => {
      if (reducedMotion) return
      mouseX = (e.clientX / window.innerWidth - 0.5) * 0.45
      mouseY = (e.clientY / window.innerHeight - 0.5) * 0.35
    }
    window.addEventListener('mousemove', onMouseMove, { passive: true })

    const current = { x: 0, y: -1.35, z: 0, rx: 1.05, ry: 0, s: 1.15, cz: 7.4 }
    const clock = new THREE.Clock()
    let rafId = 0

    const animate = () => {
      rafId = requestAnimationFrame(animate)
      const elapsed = clock.getElapsedTime()
      const maxScroll = document.documentElement.scrollHeight - window.innerHeight || 1
      const scrollProgress = Math.max(0, Math.min(1, window.scrollY / maxScroll))
      const target = getTargetTransform(scrollProgress)

      const ease = reducedMotion ? 1 : 0.06
      current.x = lerp(current.x, target.x + mouseX, ease)
      current.y = lerp(current.y, target.y - mouseY, ease)
      current.z = lerp(current.z, target.z, ease)
      current.rx = lerp(current.rx, target.rx + mouseY * 0.4, ease)
      current.ry = lerp(current.ry, target.ry + mouseX * 0.5, ease)
      current.s = lerp(current.s, target.s, ease)
      current.cz = lerp(current.cz, target.cz, ease)

      torusGroup.position.set(current.x, current.y, current.z)
      torusGroup.rotation.x = current.rx
      torusGroup.rotation.y = current.ry
      torusGroup.rotation.z = reducedMotion ? 0 : elapsed * 0.14 + scrollProgress * Math.PI * 1.5
      torusGroup.scale.setScalar(current.s)

      camera.position.z = current.cz
      renderer.render(scene, camera)
    }

    animate()

    const onResize = () => {
      camera.aspect = window.innerWidth / window.innerHeight
      camera.updateProjectionMatrix()
      renderer.setSize(window.innerWidth, window.innerHeight)
    }
    window.addEventListener('resize', onResize)

    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('resize', onResize)
      ribGeo.dispose()
      ribMat.dispose()
      renderer.dispose()
    }
  }, [theme])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 h-screen w-screen"
    />
  )
}
