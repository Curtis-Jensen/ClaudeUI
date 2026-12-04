import { useEffect, useRef, useState } from 'react'
import type { VideoEditStatus } from '../../../../shared/types'

/** Fast while an edit runs, slow while waiting for one to start. */
const BUSY_POLL_MS = 500
const IDLE_POLL_MS = 2_000
/**
 * ffmpeg's speed is an average, so a render that slows down keeps raising its own
 * estimate. The countdown only moves later when it is this far short, and not more
 * often than once per PUSH_BACK_MS, so it reads as a clock counting down.
 */
const PUSH_BACK_RATIO = 1.25
const PUSH_BACK_MS = 15_000

function formatClock(seconds: number): string {
  const rounded = Math.max(0, Math.round(seconds))
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')}`
}

/**
 * When the edit should finish, epoch ms. Moves earlier whenever the estimate does,
 * later only when the countdown is clearly too short.
 */
export function nextFinishAt(
  current: { finishAt: number; movedAt: number } | null,
  secondsLeft: number,
  now: number
): { finishAt: number; movedAt: number } {
  const estimate = now + secondsLeft * 1000
  if (!current || estimate < current.finishAt) return { finishAt: estimate, movedAt: now }
  const shownLeft = Math.max(0, current.finishAt - now)
  const isFarShort = secondsLeft * 1000 > shownLeft * PUSH_BACK_RATIO + 2_000
  if (isFarShort && now - current.movedAt >= PUSH_BACK_MS)
    return { finishAt: estimate, movedAt: now }
  return current
}

/**
 * Sidebar card for a video edit Claude is running through vedit: a bar that fills as
 * ffmpeg works, with a time-left guess. The files are read in the main process
 * (core/services/video-edit-watch.ts); the card is hidden when no edit is running.
 */
export function VideoEditCard(): React.JSX.Element | null {
  const [status, setStatus] = useState<VideoEditStatus | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const finish = useRef<{ finishAt: number; movedAt: number; startedAt: number } | null>(null)
  const isRunning = status?.phase === 'running'

  // A one-second tick so the clocks move between polls.
  useEffect(() => {
    if (!isRunning) return
    const tick = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(tick)
  }, [isRunning])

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
      // A new job (or none) starts its countdown over.
      if (next?.phase !== 'running' || next.startedAt !== finish.current?.startedAt) {
        finish.current = null
      }
      if (next?.phase === 'running' && next.secondsLeft !== null) {
        finish.current = {
          ...nextFinishAt(finish.current, next.secondsLeft, Date.now()),
          startedAt: next.startedAt
        }
      }
      setStatus(next)
      setNow(Date.now())
      timer = setTimeout(poll, next?.phase === 'running' ? BUSY_POLL_MS : IDLE_POLL_MS)
    }
    void poll()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [])

  if (!status) return null

  const elapsed = formatClock(((status.finishedAt ?? now) - status.startedAt) / 1000)
  const secondsLeft = finish.current ? (finish.current.finishAt - now) / 1000 : null
  const detail =
    status.phase === 'done'
      ? `Done! Took ${elapsed}`
      : status.phase === 'failed'
        ? `Failed after ${elapsed}`
        : secondsLeft === null
          ? `${elapsed} so far · starting…`
          : secondsLeft < 1
            ? `${elapsed} so far · almost done…`
            : `${elapsed} so far · about ${formatClock(secondsLeft)} left`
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
