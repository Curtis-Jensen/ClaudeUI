/**
 * "Ready for review" inside a sidebar folder: a thread that is not working (idle, or
 * waiting on the user) and has an open pull request. Folders list those first, earliest
 * ready first, so whichever agent finishes first is the one reviewed first.
 *
 * When a thread became ready is not recorded anywhere, so its last activity stands in for
 * it: a thread that has stopped working last did something when it stopped.
 *
 * Which threads have an open PR is reported by {@link ReviewReadyWatcher} rows (one per
 * thread of an open folder), since a thread's PRs are only known through
 * `useSessionPrs`. Per client and in memory only.
 */
import { useMemo } from 'react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { useSessionStore, type PerSessionState } from '../stores/session-store'
import { countDotTasks } from './task-types'

interface OpenPrState {
  /** session id → true while one of its PRs is open (not draft, merged or closed). */
  ids: Readonly<Record<string, true>>
  setOpenPr: (sessionId: string, open: boolean) => void
}

export const useOpenPrSessions = create<OpenPrState>((set) => ({
  ids: {},
  setOpenPr: (sessionId, open) =>
    set((s) => {
      if (!!s.ids[sessionId] === open) return s
      const { [sessionId]: _old, ...rest } = s.ids
      return { ids: open ? { ...rest, [sessionId]: true } : rest }
    })
}))

/**
 * Busy as the status dot judges it: a turn running (not stopped on a question for the
 * user), background tasks that will wake it, or an engine that stalled. A session with no
 * live entry is not working.
 */
export function isSessionBusy(
  sess:
    | Pick<PerSessionState, 'status' | 'pendingApprovals' | 'stall' | 'activeTasks' | 'sdkActive'>
    | undefined
): boolean {
  if (!sess) return false
  if (sess.status?.state === 'running' && sess.pendingApprovals.length === 0) return true
  if (countDotTasks(sess.activeTasks, !!sess.sdkActive) > 0) return true
  return !!sess.stall
}

/** The threads ready for review right now: an open PR, and not working. */
export function useReviewReadyIds(): ReadonlySet<string> {
  const withPr = useOpenPrSessions((s) => s.ids)
  const ready = useSessionStore(
    useShallow((s) => Object.keys(withPr).filter((id) => !isSessionBusy(s.sessions[id])))
  )
  return useMemo(() => new Set(ready), [ready])
}

interface ThreadLike {
  sessionId: string
  lastActivityAt: number
}

/** Ready threads first, earliest ready first; the rest keep their order. */
export function orderReadyFirst<T extends ThreadLike>(
  sessions: readonly T[],
  ready: ReadonlySet<string>
): T[] {
  const first = sessions
    .filter((s) => ready.has(s.sessionId))
    .sort((a, b) => a.lastActivityAt - b.lastActivityAt)
  if (first.length === 0) return [...sessions]
  return [...first, ...sessions.filter((s) => !ready.has(s.sessionId))]
}

/**
 * A folder's project groups with ready threads on top: each group's threads ready-first,
 * and the groups holding a ready thread ahead of the rest, ordered by their earliest ready
 * thread. Groups with none keep their order.
 */
export function orderFolderGroups<G extends { sessions: readonly ThreadLike[] }>(
  groups: readonly G[],
  ready: ReadonlySet<string>
): G[] {
  if (ready.size === 0) return [...groups]
  const readyAt = (g: G): number =>
    Math.min(
      ...g.sessions.filter((s) => ready.has(s.sessionId)).map((s) => s.lastActivityAt),
      Infinity
    )
  const withOrder = groups.map((g) => ({
    ...g,
    sessions: orderReadyFirst(g.sessions, ready)
  })) as G[]
  const lead = withOrder.filter((g) => readyAt(g) !== Infinity)
  lead.sort((a, b) => readyAt(a) - readyAt(b))
  return [...lead, ...withOrder.filter((g) => readyAt(g) === Infinity)]
}
