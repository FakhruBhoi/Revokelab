import { useState, type ReactNode } from 'react'
import { cn } from '../lib/utils'

interface SmartImageProps {
  src: string
  alt: string
  className?: string
  imageClassName?: string
  fallback?: ReactNode
  loading?: 'eager' | 'lazy'
}

export function SmartImage({
  src,
  alt,
  className,
  imageClassName,
  fallback,
  loading = 'eager',
}: SmartImageProps) {
  const [failed, setFailed] = useState(false)
  const positioned = /(^|\s)(absolute|fixed|sticky)(\s|$)/.test(className ?? '')
  const imageFit = /(^|\s)object-(contain|cover|fill|none|scale)/.test(imageClassName ?? '')

  return (
    <div className={cn(!positioned && 'relative', 'overflow-hidden', className)}>
      {!failed ? (
        <img
          src={src}
          alt={alt}
          loading={loading}
          onError={() => setFailed(true)}
          className={cn('h-full w-full', !imageFit && 'object-cover', imageClassName)}
        />
      ) : (
        <div className="asset-fallback" role="img" aria-label={alt}>
          {fallback ?? (
            <>
              <span className="asset-fallback-ring" />
              <span className="font-mono text-[9px] uppercase tracking-[0.24em] text-emerald-300/60">
                Secure render
              </span>
            </>
          )}
        </div>
      )}
    </div>
  )
}

interface SmartVideoProps {
  sources: string | string[]
  className?: string
  videoClassName?: string
  poster?: string
  fallback?: ReactNode
  autoPlay?: boolean
  loop?: boolean
  muted?: boolean
  playsInline?: boolean
  controls?: boolean
  onEnded?: () => void
}

export function SmartVideo({
  sources,
  className,
  videoClassName,
  poster,
  fallback,
  autoPlay = true,
  loop = true,
  muted = true,
  playsInline = true,
  controls = false,
  onEnded,
}: SmartVideoProps) {
  const candidates = Array.isArray(sources) ? sources : [sources]
  const [index, setIndex] = useState(0)
  const [failed, setFailed] = useState(false)
  const positioned = /(^|\s)(absolute|fixed|sticky)(\s|$)/.test(className ?? '')
  const videoFit = /(^|\s)object-(contain|cover|fill|none|scale)/.test(videoClassName ?? '')

  return (
    <div className={cn(!positioned && 'relative', 'overflow-hidden bg-[#050807]', className)}>
      {!failed ? (
        <video
          key={candidates[index]}
          src={candidates[index]}
          poster={poster}
          autoPlay={autoPlay}
          loop={loop}
          muted={muted}
          playsInline={playsInline}
          controls={controls}
          preload="metadata"
          onEnded={onEnded}
          onError={() => {
            if (index < candidates.length - 1) setIndex(index + 1)
            else setFailed(true)
          }}
          className={cn('h-full w-full', !videoFit && 'object-cover', videoClassName)}
        />
      ) : (
        <div className="absolute inset-0">
          {fallback ?? <div className="video-fallback" aria-hidden="true" />}
        </div>
      )}
    </div>
  )
}
