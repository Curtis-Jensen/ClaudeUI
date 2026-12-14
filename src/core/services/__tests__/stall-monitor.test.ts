import { describe, it, expect, vi } from 'vitest'

vi.mock('../logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

import {
  createStallMonitor,
  judgeStall,
  STALL_MIN_TURN_MS,
  STALL_SILENCE_MS,
  STALL_TOOL_SILENCE_MS,
  type ProcessProbe,
  type StallFacts
} from '../stall-monitor'
import type { ISession } from '../../providers/ISession'
import type { StallProbe } from '../../../shared/types'

const SEC = 1000
const NOW = 10_000_000

/** A turn 4 min old whose last frame just arrived: healthy unless a test changes it. */
const facts = (o: Partial<StallFacts> = {}): StallFacts => ({
  running: true,
  turnStartedAt: NOW - 4 * 60 * SEC,
  lastActivityAt: NOW,
  pid: 4242,
  processExited: false,
  openToolCount: 0,
  approvalParked: false,
  liveTaskCount: 0,
  pidDead: false,
  pidStopped: false,
  ...o
})
const quietFor = (ms: number, o: Partial<StallFacts> = {}): StallFacts =>
  facts({ lastActivityAt: NOW - ms, ...o })

describe('judgeStall', () => {
  it('a turn that is not running is never stalled', () => {
    expect(judgeStall(facts({ running: false, pidDead: true }), NOW)).toBeNull()
    expect(judgeStall(facts({ turnStartedAt: null, pidDead: true }), NOW)).toBeNull()
  })

  it('a turn is judged only once it has run STALL_MIN_TURN_MS (2:59 vs 3:00)', () => {
    const at = (age: number): StallFacts =>
      facts({ turnStartedAt: NOW - age, lastActivityAt: NOW - 10 * 60 * SEC, pidDead: true })
    expect(judgeStall(at(STALL_MIN_TURN_MS - SEC), NOW)).toBeNull()
    expect(judgeStall(at(STALL_MIN_TURN_MS), NOW)).toBe('dead')
  })

  it('a dead process is `dead`, whether it exited or its pid is gone', () => {
    expect(judgeStall(facts({ processExited: true }), NOW)).toBe('dead')
    expect(judgeStall(facts({ pidDead: true }), NOW)).toBe('dead')
  })

  it('dead beats a parked approval and live tasks', () => {
    expect(judgeStall(facts({ pidDead: true, approvalParked: true, liveTaskCount: 2 }), NOW)).toBe(
      'dead'
    )
  })

  it('a stopped process is `stopped`, even with an approval parked', () => {
    expect(judgeStall(facts({ pidStopped: true }), NOW)).toBe('stopped')
    expect(judgeStall(facts({ pidStopped: true, approvalParked: true }), NOW)).toBe('stopped')
  })

  it('silence: 4:59 is fine, 5:00 is `silent`', () => {
    expect(judgeStall(quietFor(STALL_SILENCE_MS - SEC), NOW)).toBeNull()
    expect(judgeStall(quietFor(STALL_SILENCE_MS), NOW)).toBe('silent')
  })

  it('an open tool call gets the longer allowance: 11:59 vs 12:00', () => {
    expect(judgeStall(quietFor(STALL_TOOL_SILENCE_MS - SEC, { openToolCount: 1 }), NOW)).toBeNull()
    expect(judgeStall(quietFor(STALL_TOOL_SILENCE_MS, { openToolCount: 1 }), NOW)).toBe('silent')
  })

  it('a parked approval or question is never `silent`', () => {
    expect(judgeStall(quietFor(60 * 60 * SEC, { approvalParked: true }), NOW)).toBeNull()
  })

  it('live background tasks are never `silent`', () => {
    expect(judgeStall(quietFor(60 * 60 * SEC, { liveTaskCount: 1 }), NOW)).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// The sweep
// ---------------------------------------------------------------------------

function fakeSession(
  routingId: string,
  probe: StallProbe | null
): ISession & {
  probe: StallProbe | null
} {
  const s = { routingId, probe, stallProbe: () => s.probe }
  return s as unknown as ISession & { probe: StallProbe | null }
}

const probeOf = (o: Partial<StallProbe> = {}): StallProbe => {
  const { pidDead: _d, pidStopped: _s, ...p } = facts(o)
  return p
}

function harness(initial: ISession[]) {
  const sessions = [...initial]
  const emitted: Array<[string, unknown[]]> = []
  const processProbe: ProcessProbe = {
    isAlive: vi.fn(() => true),
    isStopped: vi.fn(async () => false)
  }
  let now = NOW
  const monitor = createStallMonitor({
    manager: { forEach: (fn) => sessions.forEach(fn) },
    emit: (channel, args) => emitted.push([channel, args]),
    processProbe,
    now: () => now
  })
  return {
    monitor,
    sessions,
    emitted,
    processProbe,
    advance: (ms: number) => (now += ms)
  }
}

describe('createStallMonitor', () => {
  it('emits only on change: set once, then nothing, then cleared', async () => {
    const s = fakeSession('a', probeOf({ lastActivityAt: NOW - STALL_SILENCE_MS }))
    const h = harness([s])
    await h.monitor.sweep()
    expect(h.emitted).toEqual([
      [
        'session:stall',
        ['a', { reason: 'silent', detectedAt: NOW, lastActivityAt: NOW - STALL_SILENCE_MS }]
      ]
    ])
    h.advance(30 * SEC)
    await h.monitor.sweep()
    expect(h.emitted).toHaveLength(1)
    // The engine speaks again: cleared once.
    s.probe = probeOf({ lastActivityAt: NOW + 30 * SEC })
    await h.monitor.sweep()
    await h.monitor.sweep()
    expect(h.emitted).toHaveLength(2)
    expect(h.emitted[1]).toEqual(['session:stall', ['a', null]])
  })

  it('a change of reason is emitted again', async () => {
    const s = fakeSession('a', probeOf({ lastActivityAt: NOW - STALL_SILENCE_MS }))
    const h = harness([s])
    await h.monitor.sweep()
    vi.mocked(h.processProbe.isAlive).mockReturnValue(false)
    await h.monitor.sweep()
    expect(h.emitted.map(([, [, info]]) => (info as { reason: string }).reason)).toEqual([
      'silent',
      'dead'
    ])
  })

  it('uses the process probe: a gone pid is `dead`, a stopped one `stopped`', async () => {
    const h = harness([fakeSession('a', probeOf())])
    vi.mocked(h.processProbe.isStopped).mockResolvedValue(true)
    await h.monitor.sweep()
    expect(h.processProbe.isAlive).toHaveBeenCalledWith(4242)
    expect(h.emitted[0][1][1]).toMatchObject({ reason: 'stopped' })
  })

  it('does not probe the process of a turn too young to judge', async () => {
    const h = harness([fakeSession('a', probeOf({ turnStartedAt: NOW - SEC }))])
    await h.monitor.sweep()
    expect(h.processProbe.isAlive).not.toHaveBeenCalled()
    expect(h.emitted).toEqual([])
  })

  it('a session whose turn ended (probe null) clears its stall', async () => {
    const s = fakeSession('a', probeOf({ processExited: true }))
    const h = harness([s])
    await h.monitor.sweep()
    s.probe = null
    await h.monitor.sweep()
    expect(h.emitted.map(([, [, info]]) => info && 'set')).toEqual(['set', null])
  })

  it('drops a session that left the manager, so a new one under the id starts clean', async () => {
    const s = fakeSession('a', probeOf({ processExited: true }))
    const h = harness([s])
    await h.monitor.sweep()
    h.sessions.length = 0
    await h.monitor.sweep()
    // Nothing is emitted for a session that is gone.
    expect(h.emitted).toHaveLength(1)
    // It comes back stalled the same way: emitted afresh, because the entry was dropped.
    h.sessions.push(fakeSession('a', probeOf({ processExited: true })))
    await h.monitor.sweep()
    expect(h.emitted).toHaveLength(2)
  })

  it('skips sessions without stallProbe', async () => {
    const plain = { routingId: 'p' } as unknown as ISession
    const h = harness([plain])
    await h.monitor.sweep()
    expect(h.emitted).toEqual([])
  })

  it('start runs the sweep on its interval and stop ends it', async () => {
    vi.useFakeTimers()
    try {
      const h = harness([fakeSession('a', probeOf({ processExited: true }))])
      h.monitor.start()
      await vi.advanceTimersByTimeAsync(30 * SEC)
      expect(h.emitted).toHaveLength(1)
      h.monitor.stop()
      h.sessions[0] = fakeSession('a', null)
      await vi.advanceTimersByTimeAsync(60 * SEC)
      expect(h.emitted).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
