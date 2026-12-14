import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CYCLE_S,
  SESSION_DOT_STATES,
  deriveSessionDotState,
  statusDotLabel,
  type SessionDotInput
} from '../StatusDot'

const base: SessionDotInput = {
  active: false,
  needsAttention: false,
  isRunning: false,
  isSdkActive: false,
  isWatching: false,
  waitingOnUser: false,
  stalled: false,
  runningSubagents: 0
}
const derive = (o: Partial<SessionDotInput>): string => deriveSessionDotState({ ...base, ...o })

describe('deriveSessionDotState', () => {
  it('attention beats running beats subagents', () => {
    const all = { needsAttention: true, isRunning: true, isSdkActive: true, runningSubagents: 2 }
    expect(derive(all)).toBe('attention')
    expect(derive({ ...all, needsAttention: false })).toBe('running')
    expect(derive({ ...all, needsAttention: false, isRunning: false })).toBe('subagents')
  })

  it('an idle live session with subagents still working is `subagents`, not `idle`', () => {
    expect(derive({ isSdkActive: true, runningSubagents: 1 })).toBe('subagents')
    expect(derive({ isSdkActive: true, runningSubagents: 0 })).toBe('idle')
  })

  it('work that outlives a dead process (a dispatched X-Agent) is `subagents`, not `inactive`', () => {
    // The caller counts by liveness (`countDotTasks`): a count here is work that is really running.
    expect(derive({ runningSubagents: 1 })).toBe('subagents')
    expect(derive({ isWatching: true, runningSubagents: 1 })).toBe('subagents')
    expect(derive({ isWatching: true })).toBe('watching')
  })

  it('a turn stopped on a question or permission card is `attention`, never `running`', () => {
    expect(
      derive({ needsAttention: true, isRunning: true, isSdkActive: true, waitingOnUser: true })
    ).toBe('attention')
    // Once the thread has been opened (attention cleared), a card still left open stops asking.
    expect(derive({ isRunning: true, isSdkActive: true, waitingOnUser: true })).toBe('idle')
    // The open thread shows the card itself, so its row just stops working.
    expect(derive({ active: true, isRunning: true, isSdkActive: true, waitingOnUser: true })).toBe(
      'idle'
    )
  })

  it('a stalled session is `stalled`: after attention, before running', () => {
    const running = { isRunning: true, isSdkActive: true, runningSubagents: 1 }
    expect(derive({ ...running, stalled: true })).toBe('stalled')
    expect(derive({ ...running, stalled: true, needsAttention: true })).toBe('attention')
    // The open thread never shows attention, but still shows the stall.
    expect(derive({ ...running, stalled: true, needsAttention: true, active: true })).toBe(
      'stalled'
    )
  })

  it('the active session does not show attention', () => {
    expect(derive({ active: true, needsAttention: true, isSdkActive: true })).toBe('idle')
  })

  it('falls through to watching, then inactive', () => {
    expect(derive({ isWatching: true })).toBe('watching')
    expect(derive({})).toBe('inactive')
  })
})

describe('statusDotLabel', () => {
  it('names the state alone with no background tasks', () => {
    expect(statusDotLabel('running', 0)).toBe('Working')
    expect(statusDotLabel('inactive', 0)).toBe('Not running')
    expect(statusDotLabel('failed', 0)).toBe('Failed')
    expect(statusDotLabel('stalled', 0)).toBe('Stalled — engine stopped responding')
  })

  it('appends the background-task count, singular and plural (X-Agents, shells and monitors too)', () => {
    expect(statusDotLabel('running', 1)).toBe('Working · 1 background task running')
    expect(statusDotLabel('attention', 3)).toBe('Needs attention · 3 background tasks running')
  })

  it('the subagents state reads as just the count', () => {
    expect(statusDotLabel('subagents', 1)).toBe('1 background task running')
    expect(statusDotLabel('subagents', 2)).toBe('2 background tasks running')
  })
})

// The rules must survive merges (a stylesheet move once nearly dropped them) and `CYCLE_S`
// must match the CSS cycle, because every dot's phase is taken modulo it.
describe('the status-dot rules in app.css', () => {
  const css = readFileSync(join(__dirname, '../../../assets/app.css'), 'utf-8')

  it.each(SESSION_DOT_STATES)('colours the `%s` state', (state) => {
    expect(css).toContain(`.status-dot[data-state='${state}']`)
  })

  it.each(['status-dot-dip', 'status-dot-glow', 'status-dot-ring'])(
    'defines @keyframes %s',
    (name) => {
      expect(css).toContain(`@keyframes ${name}`)
    }
  )

  it('draws `failed` steady (no ripple) and in the themed danger colour', () => {
    const rule = css.match(/\.status-dot\[data-state='failed'\]\s*\{([^}]*)\}/)
    expect(rule?.[1]).toContain('--dot-color: var(--color-danger)')
    expect(css).toContain('--color-danger:')
  })

  it('every ripple animation runs one CYCLE_S-second cycle', () => {
    const durations: number[] = []
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '')
    for (const rule of rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!rule[1].trim().startsWith('.status-dot--ripple')) continue
      for (const m of rule[2].matchAll(/animation:\s*status-dot-[\w-]+\s+([\d.]+)s/g)) {
        durations.push(Number(m[1]))
      }
    }
    // The base rule, ::before and ::after (not the reduced-motion `animation: none`).
    expect(durations).toHaveLength(3)
    for (const d of durations) expect(d).toBe(CYCLE_S)
  })
})
