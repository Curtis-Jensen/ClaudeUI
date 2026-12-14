import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  DevServerControlAction,
  DevServerControlStatus,
  DevServerStatus
} from '../../../../shared/types'

/** Fast while the bar moves, slow while nothing is expected to change. */
const BUSY_POLL_MS = 1_000
const IDLE_POLL_MS = 3_000
/** crm-dev.sh runs in a login shell, so it is asked less often than the readiness watch. */
const CONTROL_STARTING_POLL_MS = 3_000
const CONTROL_IDLE_POLL_MS = 20_000

const PENDING_LABEL: Record<DevServerControlAction, string> = {
  start: 'starting…',
  stop: 'stopping…',
  restart: 'restarting…'
}

function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

const folderName = (dir: string | undefined): string => dir?.split('/').filter(Boolean).pop() ?? ''

const buttonClass =
  'px-1.5 py-0.5 rounded border border-border/60 text-text-secondary hover:bg-white/10 hover:text-text-primary disabled:opacity-50 disabled:pointer-events-none'

/**
 * Sidebar card for the local Vite dev server (by default the CRM on port 9038):
 * Start / Stop / Restart through `~/Tools/crm-dev.sh` (core/services/dev-server-control.ts),
 * plus how far its first compile has got and when it is truly ready
 * (core/services/dev-server-watch.ts). This only polls; polling the readiness status
 * is what keeps that watch running.
 */
export function DevServerCard(): React.JSX.Element | null {
  const [status, setStatus] = useState<DevServerStatus | null>(null)
  const [control, setControl] = useState<DevServerControlStatus | null>(null)
  const [pending, setPending] = useState<DevServerControlAction | null>(null)
  const [error, setError] = useState<string | null>(null)
  const controlTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const unmounted = useRef(false)

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async (): Promise<void> => {
      let next: DevServerStatus | null = null
      try {
        next = await window.api.getDevServerStatus()
      } catch {
        // A host without the channel (an older server): leave the card hidden.
      }
      if (cancelled) return
      setStatus(next)
      const busy = next?.phase === 'starting' || next?.phase === 'compiling'
      timer = setTimeout(poll, busy ? BUSY_POLL_MS : IDLE_POLL_MS)
    }
    void poll()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [])

  /** Ask crm-dev.sh again soon while it says starting, rarely otherwise. */
  const scheduleControlPoll = useCallback((next: DevServerControlStatus | null): void => {
    clearTimeout(controlTimer.current)
    if (unmounted.current || !next) return
    controlTimer.current = setTimeout(
      () => void pollControlRef.current(),
      next.state === 'starting' ? CONTROL_STARTING_POLL_MS : CONTROL_IDLE_POLL_MS
    )
  }, [])

  const pollControl = useCallback(async (): Promise<void> => {
    let next: DevServerControlStatus | null = null
    try {
      next = await window.api.getDevServerControlStatus()
    } catch {
      // No script or no channel: no buttons.
    }
    if (unmounted.current) return
    setControl(next)
    scheduleControlPoll(next)
  }, [scheduleControlPoll])
  const pollControlRef = useRef(pollControl)
  pollControlRef.current = pollControl

  useEffect(() => {
    unmounted.current = false
    void pollControl()
    return () => {
      unmounted.current = true
      clearTimeout(controlTimer.current)
    }
  }, [pollControl])

  const run = async (action: DevServerControlAction): Promise<void> => {
    setPending(action)
    setError(null)
    clearTimeout(controlTimer.current)
    try {
      const next = await window.api.controlDevServer(action)
      if (unmounted.current) return
      setControl(next)
      scheduleControlPoll(next)
    } catch (err) {
      if (unmounted.current) return
      setError(err instanceof Error ? err.message : String(err))
      void pollControl()
    } finally {
      if (!unmounted.current) setPending(null)
    }
  }

  if (!control && (!status || status.phase === 'disabled')) return null

  const elapsed = status?.startedAt
    ? formatElapsed((status.finishedAt ?? Date.now()) - status.startedAt)
    : ''
  const percent = status && status.total > 0 ? Math.floor((status.done / status.total) * 100) : 0
  const name = status?.name ?? 'CRM'
  const folder = folderName(control?.dir)
  const compiling = status?.phase === 'compiling'

  return (
    <div
      data-testid="dev-server-card"
      data-phase={status?.phase}
      data-state={control?.state}
      className="border-t border-border/50 px-3 py-1.5 text-[11px] text-text-muted"
      title={control?.dir ? `${control.dir}\n${status?.url ?? ''}` : status?.url}
    >
      {control && (
        <div data-testid="dev-server-control" className="flex items-center gap-1.5">
          {pending ? (
            <>
              <span className="w-1.5 h-1.5 rounded-full bg-warning animate-pulse" />
              <span className="flex-1 truncate">
                {name} server {PENDING_LABEL[pending]}
              </span>
            </>
          ) : control.state === 'stopped' ? (
            <button
              type="button"
              data-testid="dev-server-start"
              className={`${buttonClass} flex-1 text-left`}
              onClick={() => void run('start')}
            >
              ▶ Start {name} server
            </button>
          ) : control.state === 'starting' ? (
            <>
              <span className="w-1.5 h-1.5 rounded-full bg-warning animate-pulse" />
              <span className="flex-1 truncate">{name} server starting…</span>
              <button
                type="button"
                data-testid="dev-server-stop"
                className={buttonClass}
                onClick={() => void run('stop')}
              >
                Stop
              </button>
            </>
          ) : (
            <>
              <span className="w-1.5 h-1.5 rounded-full bg-success shrink-0" />
              <span className="flex-1 min-w-0 truncate">
                <span className="text-text-secondary">{name} server running</span>
                {folder && <span className="font-mono"> · {folder}</span>}
              </span>
              <button
                type="button"
                data-testid="dev-server-stop"
                className={buttonClass}
                onClick={() => void run('stop')}
              >
                Stop
              </button>
              <button
                type="button"
                data-testid="dev-server-restart"
                className={buttonClass}
                onClick={() => void run('restart')}
              >
                Restart
              </button>
            </>
          )}
        </div>
      )}

      {error && (
        <div data-testid="dev-server-error" className="mt-0.5 text-danger break-words">
          {error}
        </div>
      )}

      {!control && status?.phase === 'off' && (
        <div className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-text-muted/50" />
          <span>{name} dev server is off</span>
        </div>
      )}

      {!control && status?.phase === 'starting' && (
        <div className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-warning animate-pulse" />
          <span className="flex-1">{name} dev server starting…</span>
          <span className="tabular-nums">{elapsed}</span>
        </div>
      )}

      {/* While the script says running, Vite may still be compiling: show how far it has got. */}
      {status && compiling && (!control || control.state === 'running') && (
        <div className={control ? 'mt-1' : undefined}>
          <div className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" />
            <span className="flex-1">Compiling {name}</span>
            <span className="tabular-nums">{elapsed}</span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
            <div
              data-testid="dev-server-bar"
              className="h-full bg-accent transition-[width] duration-500"
              style={{ width: `${percent}%` }}
            />
          </div>
          <div className="mt-0.5 tabular-nums">
            {percent}% · {status.done.toLocaleString()} / {status.total.toLocaleString()} files
          </div>
        </div>
      )}

      {!control && status?.phase === 'ready' && (
        <div className="flex items-center gap-1.5">
          <span className="text-success">✓</span>
          <span className="flex-1 truncate text-text-secondary">{name} ready</span>
          <span className="tabular-nums whitespace-nowrap" title={`${status.failed} failed`}>
            {status.total.toLocaleString()} files · {elapsed}
          </span>
        </div>
      )}
    </div>
  )
}
