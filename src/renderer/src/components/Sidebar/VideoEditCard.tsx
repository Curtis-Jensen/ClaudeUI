import { useEffect, useState } from 'react'
import type { VideoEditStatus } from '../../../../shared/types'

/** Fast while an edit runs, slow while waiting for one to start. */
const BUSY_POLL_MS = 500
const IDLE_POLL_MS = 2_000

function formatLeft(seconds: number): string {
  const rounded = Math.max(1, Math.round(seconds))
  if (rounded < 60) return `about ${rounded}s left`
  return `about ${Math.floor(rounded / 60)}m ${rounded % 60}s left`
}

/**
 * Sidebar card for a video edit Claude is running through vedit: a bar that fills as
 * ffmpeg works, with a time-left guess. The files are read in the main process
 * (core/services/video-edit-watch.ts); the card is hidden when no edit is running.
 */
export function VideoEditCard(): React.JSX.Element | null {
  const [status, setStatus] = useState<VideoEditStatus | null>(null)

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async (): Promise<void> => {
      let next: VideoEditStatus | null = null
      try {
        next = await window.api.getVideoEditStatus()
      } catch {
        // A host without the channel (an older server): leave the card hidden.
      }
      if (cancelled) return
      setStatus(next)
      timer = setTimeout(poll, next?.phase === 'running' ? BUSY_POLL_MS : IDLE_POLL_MS)
    }
    void poll()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [])

  if (!status) return null

  const detail =
    status.phase === 'done'
      ? 'Done!'
      : status.phase === 'failed'
        ? 'Failed'
        : status.secondsLeft === null
          ? 'Starting…'
          : formatLeft(status.secondsLeft)
  const barColor =
    status.phase === 'done' ? 'bg-success' : status.phase === 'failed' ? 'bg-danger' : 'bg-accent'

  return (
    <div
      data-testid="video-edit-card"
      data-phase={status.phase}
      className="border-t border-border/50 px-3 py-1.5 text-[11px] text-text-muted"
    >
      <div className="flex items-center gap-1.5">
        <span>🎬</span>
        <span className="flex-1 truncate text-text-secondary">{status.label}</span>
        <span className="tabular-nums">{status.percent}%</span>
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
        <div
          data-testid="video-edit-bar"
          className={`h-full ${barColor} transition-[width] duration-500`}
          style={{ width: `${status.percent}%` }}
        />
      </div>
      <div className="mt-0.5 tabular-nums">{detail}</div>
    </div>
  )
}
