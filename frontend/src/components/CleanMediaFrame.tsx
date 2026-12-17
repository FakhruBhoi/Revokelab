import { useState, type CSSProperties, type ReactNode } from 'react'
import { cn } from '../lib/utils'

type CleanMediaFrameProps = {
  /** One source, or a list of fallbacks tried in order. */
  src: string | string[]
  kind?: 'video' | 'image'
  alt?: string
  className?: string
  mediaClassName?: string
  style?: CSSProperties
  poster?: string
  autoPlay?: boolean
  loop?: boolean
  muted?: boolean
  playsInline?: boolean
  controls?: boolean
  preload?: 'auto' | 'metadata' | 'none'
  fit?: 'cover' | 'contain'
  /** Push the inner media past the clipped edge so corner marks never show. */
  watermarkSafe?: boolean
  /** Edge treatment: radial dissolve (default) or soft feathered rectangle. */
  maskMode?: 'radial' | 'feather'
  vignette?: boolean
  cornerMask?: boolean
  fallback?: ReactNode
  overlay?: ReactNode
  loading?: 'eager' | 'lazy'
  onEnded?: () => void
  onLoadedData?: () => void
}

const RADIAL_MASK: CSSProperties = {
  maskImage: 'radial-gradient(circle at center, black 34%, transparent 64%)',
  WebkitMaskImage: 'radial-gradient(circle at center, black 34%, transparent 64%)',
  maskRepeat: 'no-repeat',
  WebkitMaskRepeat: 'no-repeat',
  maskSize: '100% 100%',
  WebkitMaskSize: '100% 100%',
}

const FEATHER_MASK: CSSProperties = {
  maskImage:
    'linear-gradient(to right, transparent 0%, black 10%, black 90%, transparent 100%), linear-gradient(to bottom, transparent 0%, black 8%, black 92%, transparent 100%)',
  WebkitMaskImage:
    'linear-gradient(to right, transparent 0%, black 10%, black 90%, transparent 100%), linear-gradient(to bottom, transparent 0%, black 8%, black 92%, transparent 100%)',
  maskComposite: 'intersect',
  WebkitMaskComposite: 'source-in',
  maskRepeat: 'no-repeat',
  WebkitMaskRepeat: 'no-repeat',
  maskSize: '100% 100%',
  WebkitMaskSize: '100% 100%',
}

/**
 * One clean frame for every video and render in the app.
 *
 * Videos have no rectangular box background: the inner media is scaled past
 * the edge, the bottom-right corner is clipped away, and an alpha mask on the
 * frame dissolves the video edges into the page. In dark mode the media is
 * screened onto the canvas so only the glowing subject remains visible.
 */
export function CleanMediaFrame({
  src,
  kind = 'video',
  alt = '',
  className,
  mediaClassName,
  style,
  poster,
  autoPlay = true,
  loop = true,
  muted = true,
  playsInline = true,
  controls = false,
  preload = 'metadata',
  fit = 'cover',
  watermarkSafe = true,
  maskMode = 'radial',
  vignette = false,
  cornerMask = false,
  fallback,
  overlay,
  loading = 'lazy',
  onEnded,
  onLoadedData,
}: CleanMediaFrameProps) {
  const candidates = Array.isArray(src) ? src : [src]
  const [index, setIndex] = useState(0)
  const [failed, setFailed] = useState(false)
  const current = candidates[Math.min(index, candidates.length - 1)]
  const isImage = kind === 'image'

  const cropStyle: CSSProperties = watermarkSafe
    ? { clipPath: 'inset(0 6% 8% 0)', WebkitClipPath: 'inset(0 6% 8% 0)' }
    : {}

  // The mask lives on the outer frame so a blended video is still clipped.
  const frameStyle: CSSProperties = {
    ...style,
    ...(isImage ? undefined : maskMode === 'feather' ? FEATHER_MASK : RADIAL_MASK),
  }

  return (
    <div style={frameStyle} className={cn('relative overflow-hidden bg-transparent', className)}>
      {!failed &&
        (isImage ? (
          <img
            src={current}
            alt={alt}
            loading={loading}
            onError={() => setFailed(true)}
            className={cn(
              'h-full w-full origin-center object-contain',
              watermarkSafe && 'scale-[1.12]',
              mediaClassName,
            )}
            style={cropStyle}
          />
        ) : (
          <div className="h-full w-full overflow-hidden">
            <video
              key={current}
              src={current}
              poster={poster}
              autoPlay={autoPlay}
              loop={loop}
              muted={muted}
              playsInline={playsInline}
              controls={controls}
              preload={preload}
              aria-label={alt || undefined}
              onEnded={onEnded}
              onLoadedData={onLoadedData}
              onError={() => {
                if (index < candidates.length - 1) setIndex(index + 1)
                else setFailed(true)
              }}
              style={cropStyle}
              className={cn(
                'h-full w-full origin-center object-cover',
                watermarkSafe && maskMode !== 'feather' && 'scale-[1.16]',
                'opacity-90 contrast-110 dark:mix-blend-screen',
                fit === 'contain' && 'object-contain',
                mediaClassName,
              )}
            />
          </div>
        ))}

      {failed && (fallback ?? <div className="asset-fallback absolute inset-0" aria-hidden="true" />)}
      {overlay}

      {vignette && !isImage && (
        <div className="pointer-events-none absolute inset-0 z-[1] bg-[radial-gradient(circle_at_center,transparent_52%,var(--bg-canvas)_92%)]" />
      )}
      {cornerMask && (
        <div className="pointer-events-none absolute inset-0 z-[2] bg-gradient-to-tl from-[var(--bg-canvas)] via-transparent to-transparent opacity-90" />
      )}
    </div>
  )
}
