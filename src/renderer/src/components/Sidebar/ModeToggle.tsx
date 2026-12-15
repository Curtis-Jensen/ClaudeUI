import { useEffect } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useSessionStore } from '../../stores/session-store'
import { useProfile } from '../../lib/profile'
import { isInsideOrEqual } from '../../../../shared/profile'
import { countDotTasks } from '../../lib/task-types'
import { deriveSessionDotState } from './StatusDot'
import { lastMessageIsReply, SHINE_CYCLE_S } from './SessionItem'
import { useClockPhase } from '../../lib/clock-phase'

type Mode = 'chat' | 'code'

const GEAR_PATH =
  'M19.4 13a7.6 7.6 0 000-2l2.1-1.6a.5.5 0 00.1-.6l-2-3.5a.5.5 0 00-.6-.2l-2.5 1a7.3 7.3 0 00-1.7-1l-.4-2.6a.5.5 0 00-.5-.4h-4a.5.5 0 00-.5.4l-.4 2.6a7.3 7.3 0 00-1.7 1l-2.5-1a.5.5 0 00-.6.2l-2 3.5a.5.5 0 00.1.6L4.6 11a7.6 7.6 0 000 2l-2.1 1.6a.5.5 0 00-.1.6l2 3.5c.1.2.4.3.6.2l2.5-1c.5.4 1.1.7 1.7 1l.4 2.6c0 .2.2.4.5.4h4c.3 0 .5-.2.5-.4l.4-2.6c.6-.3 1.2-.6 1.7-1l2.5 1c.2.1.5 0 .6-.2l2-3.5a.5.5 0 00-.1-.6L19.4 13zM12 15.5a3.5 3.5 0 110-7 3.5 3.5 0 010 7z'

/** Chat / Code tabs at the top of the sidebar. Each tab shows the same signals its rows do:
 *  a turning gear while any of its threads is working, and the border shine while any has
 *  a finished reply waiting to be read (only on the tab that isn't open). A hidden thread that gets one is unhidden, so its
 *  row comes back to be read. */
export function ModeToggle({
  appMode,
  onSetAppMode,
  activeSessionId
}: {
  appMode: Mode
  onSetAppMode: (m: Mode) => void
  activeSessionId: string | null
}): React.JSX.Element {
  const chatDir = useProfile((s) => s.chatDir)
  const status = useSessionStore(
    useShallow((s) => {
      const out = {
        chatRunning: false,
        chatShine: false,
        codeRunning: false,
        codeShine: false,
        hiddenShining: ''
      }
      const hidden = new Set(s.hiddenSessionIds)
      for (const [id, sess] of Object.entries(s.sessions)) {
        const runningSubagents = countDotTasks(sess.activeTasks, !!sess.sdkActive)
        const isRunning = sess.status?.state === 'running'
        const waitingOnUser = sess.pendingApprovals.length > 0
        const dotState = deriveSessionDotState({
          active: id === activeSessionId,
          needsAttention: !!sess.needsAttention,
          isRunning,
          isSdkActive: !!sess.sdkActive,
          isWatching: !!sess.isWatching,
          waitingOnUser,
          stalled: !!sess.stall,
          runningSubagents
        })
        const shine =
          dotState === 'attention' &&
          (waitingOnUser ||
            (!isRunning && runningSubagents === 0 && lastMessageIsReply(sess.messages)))
        // A hidden thread has no row, so it lights nothing here; the effect below unhides it.
        if (hidden.has(id)) {
          if (shine) out.hiddenShining = id
          continue
        }
        const mode: Mode =
          chatDir && sess.cwd && isInsideOrEqual(chatDir, sess.cwd) ? 'chat' : 'code'
        if (dotState === 'running' || dotState === 'subagents') out[`${mode}Running`] = true
        if (shine) out[`${mode}Shine`] = true
      }
      return out
    })
  )
  const unhideSession = useSessionStore((s) => s.unhideSession)
  // One per render; unhiding it re-runs the selector, which then finds the next one.
  useEffect(() => {
    if (status.hiddenShining) unhideSession(status.hiddenShining)
  }, [status.hiddenShining, unhideSession])

  // The open tab never shines: its rows are already on screen to show the waiting reply.
  const chatShine = status.chatShine && appMode !== 'chat'
  const codeShine = status.codeShine && appMode !== 'code'
  // One phase per tab, each on the page's clock like the rows, so the tabs and rows glow together.
  const chatShinePhase = useClockPhase(chatShine, SHINE_CYCLE_S)
  const codeShinePhase = useClockPhase(codeShine, SHINE_CYCLE_S)

  return (
    <div
      data-testid="Sidebar.modeToggle"
      style={{ margin: '0 8px 8px' }}
      className="flex gap-1 p-1 rounded-lg bg-bg-hover/60"
    >
      {(['chat', 'code'] as const).map((m) => {
        const running = status[`${m}Running`]
        const label = m === 'chat' ? 'Chat' : 'Code'
        return (
          <button
            key={m}
            data-testid={`Sidebar.mode.${m}`}
            data-shine={m === 'chat' ? chatShine : codeShine}
            style={
              {
                '--shine-phase': m === 'chat' ? chatShinePhase : codeShinePhase
              } as React.CSSProperties
            }
            aria-label={label}
            title={label}
            onClick={() => onSetAppMode(m)}
            className={`relative flex-1 py-1 flex items-center justify-center rounded-md cursor-default transition-colors ${
              appMode === m
                ? 'bg-bg-primary text-text-primary shadow-sm'
                : 'text-text-muted hover:text-text-primary'
            }`}
          >
            {m === 'chat' ? (
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 12a8 8 0 01-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1121 12z" />
              </svg>
            ) : (
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M8 7l-5 5 5 5" />
                <path d="M16 7l5 5-5 5" />
              </svg>
            )}
            {running && (
              <svg
                data-testid={`Sidebar.mode.${m}.gear`}
                aria-label="Working"
                role="img"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="#000"
                className="session-gear absolute right-[7px] top-1/2 -mt-[7px] pointer-events-none"
              >
                <title>Working</title>
                <path d={GEAR_PATH} />
              </svg>
            )}
          </button>
        )
      })}
    </div>
  )
}
