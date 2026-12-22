import { describe, expect, it } from 'vitest'
import {
  isSessionBusy,
  orderFolderGroups,
  orderReadyFirst,
  useOpenPrSessions
} from '../review-ready'

const t = (
  sessionId: string,
  lastActivityAt: number
): { sessionId: string; lastActivityAt: number } => ({
  sessionId,
  lastActivityAt
})
const ids = (list: readonly { sessionId: string }[]): string[] => list.map((s) => s.sessionId)

describe('ready-for-review ordering inside a folder', () => {
  it('puts ready threads first, the earliest ready first, and keeps the rest in their order', () => {
    const list = [t('a', 50), t('b', 40), t('c', 30), t('d', 20), t('e', 10)]
    expect(ids(orderReadyFirst(list, new Set(['b', 'd'])))).toEqual(['d', 'b', 'a', 'c', 'e'])
  })

  it('changes nothing when no thread is ready', () => {
    const list = [t('a', 1), t('b', 2)]
    expect(ids(orderReadyFirst(list, new Set()))).toEqual(['a', 'b'])
    expect(ids(orderReadyFirst(list, new Set(['elsewhere'])))).toEqual(['a', 'b'])
  })

  it('moves the groups holding a ready thread up, by their earliest ready thread, sorting inside each', () => {
    const groups = [
      { name: 'repo-a', sessions: [t('a1', 90), t('a2', 80)] },
      { name: 'repo-b', sessions: [t('b1', 70), t('b2', 30)] },
      { name: 'repo-c', sessions: [t('c1', 50)] },
      { name: 'repo-d', sessions: [t('d1', 40)] }
    ]
    // b2 finished before d1, d1 before a2; repo-c has nothing ready.
    const out = orderFolderGroups(groups, new Set(['b2', 'd1', 'a2']))
    expect(out.map((g) => g.name)).toEqual(['repo-b', 'repo-d', 'repo-a', 'repo-c'])
    expect(out.map((g) => ids(g.sessions))).toEqual([['b2', 'b1'], ['d1'], ['a2', 'a1'], ['c1']])
    // The groups' other fields ride along.
    expect(out[0]).toMatchObject({ name: 'repo-b' })
  })

  it('leaves the folder as it was with nothing ready', () => {
    const groups = [{ sessions: [t('x', 1)] }, { sessions: [t('y', 2)] }]
    expect(orderFolderGroups(groups, new Set()).map((g) => ids(g.sessions))).toEqual([['x'], ['y']])
  })
})

describe('what counts as working', () => {
  const idle = {
    status: { state: 'idle' },
    pendingApprovals: [],
    stall: null,
    activeTasks: {},
    sdkActive: true
  } as unknown as Parameters<typeof isSessionBusy>[0]

  it('a running turn is busy; one stopped on a question for the user is not', () => {
    expect(isSessionBusy(idle)).toBe(false)
    const running = { ...idle!, status: { ...idle!.status, state: 'running' } } as typeof idle
    expect(isSessionBusy(running)).toBe(true)
    expect(isSessionBusy({ ...running!, pendingApprovals: [{}] } as unknown as typeof idle)).toBe(
      false
    )
  })

  it('a stalled engine is not ready, and a session with no live entry is', () => {
    expect(isSessionBusy({ ...idle!, stall: {} } as unknown as typeof idle)).toBe(true)
    expect(isSessionBusy(undefined)).toBe(false)
  })
})

describe('the open-PR register', () => {
  it('records and clears a thread, and leaves the state alone when nothing changed', () => {
    const { setOpenPr } = useOpenPrSessions.getState()
    setOpenPr('s1', true)
    const before = useOpenPrSessions.getState().ids
    setOpenPr('s1', true)
    expect(useOpenPrSessions.getState().ids).toBe(before)
    expect(before).toEqual({ s1: true })
    setOpenPr('s1', false)
    expect(useOpenPrSessions.getState().ids).toEqual({})
  })
})
