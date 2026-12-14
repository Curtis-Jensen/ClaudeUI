/**
 * The stalled-session banner above the composer. The host's stall monitor
 * (core/services/stall-monitor.ts) flags a running turn whose engine process died,
 * was stopped by the system, or went silent; the flag is replicated per session and
 * this component only renders it. "Restart session" kills that session's engine
 * process by PID and reopens the conversation where it left off (no prompt is sent).
 *
 * Same slot and column as the context-pressure banner. Wraps, 32px targets, no
 * viewport units (ADR-093), so the one component serves the desktop, the browser
 * and the phone.
 */
import { useState } from 'react'
import type { StallInfo } from '../../../../../shared/types'
import { useActiveSession, useSessionStore } from '../../../stores/session-store'

/** What the banner says for a stall, before the restart line. */
export function stalledSessionText(stall: StallInfo, now: number): string {
  switch (stall.reason) {
    case 'dead':
      return 'The engine process for this session has exited, but the turn never finished.'
    case 'stopped':
      return 'The engine process for this session is paused by the system and is not running.'
    case 'silent': {
      const minutes = Math.max(1, Math.floor((now - stall.lastActivityAt) / 60_000))
      return `This session has not heard from its engine for ${minutes} minute${minutes === 1 ? '' : 's'} and no tool is running.`
    }
  }
}

export function StalledSessionBannerView({
  stall,
  now,
  busy,
  error,
  isMobile,
  onRestart
}: {
  stall: StallInfo
  /** The clock the silence is measured against (the detection time by default). */
  now?: number
  busy?: boolean
  error?: string | null
  isMobile: boolean
  onRestart: () => void
}): React.JSX.Element {
  return (
    <div
      data-testid="StalledSessionBanner"
      data-reason={stall.reason}
      style={{ padding: '0 13px 4px' }}
    >
      <div className={`${isMobile ? 'max-w-full' : 'max-w-[740px]'} mx-auto`}>
        <div
          role="alert"
          className="px-2.5 py-1.5 rounded-lg bg-bg-secondary border border-warning/40 flex flex-wrap items-center gap-x-3 gap-y-1"
        >
          <span
            data-testid="StalledSessionBanner.text"
            className="flex-1 min-w-[200px] text-[12px] leading-4 break-words text-warning/90"
          >
            {stalledSessionText(stall, now ?? stall.detectedAt)} Restarting kills only this
            session&apos;s process and reopens the conversation where it left off.
          </span>
          <span className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="StalledSessionBanner.restart"
              disabled={busy}
              onClick={onRestart}
              className="min-h-8 px-3 rounded-md bg-accent/15 text-accent text-[12px] font-medium hover:bg-accent/25 transition-colors cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Restarting…' : 'Restart session'}
            </button>
          </span>
          {error && (
            <span
              data-testid="StalledSessionBanner.error"
              className="basis-full text-[11px] leading-4 text-danger/90 break-words"
            >
              {error}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

/** The banner for the active session, or nothing. */
export function StalledSessionBanner({
  isMobile
}: {
  isMobile: boolean
}): React.JSX.Element | null {
  const stall = useActiveSession((s) => s.stall)
  const routingId = useSessionStore((s) => s.activeSessionId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!stall || !routingId) return null

  const restart = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await window.api.restartStalledSession(routingId)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <StalledSessionBannerView
      stall={stall}
      busy={busy}
      error={error}
      isMobile={isMobile}
      onRestart={() => void restart()}
    />
  )
}
