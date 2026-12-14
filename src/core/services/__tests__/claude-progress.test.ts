import { describe, it, expect } from 'vitest'
import { ClaudeProgressTracker } from '../claude-progress'

const toolUse = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: 'assistant',
  message: {
    content: [
      { type: 'text', text: 'running it' },
      { type: 'tool_use', id }
    ]
  },
  ...extra
})
const toolResult = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] },
  ...extra
})

describe('ClaudeProgressTracker', () => {
  it('every frame is activity', () => {
    const t = new ClaudeProgressTracker(100)
    expect(t.lastActivityAt).toBe(100)
    t.noteFrame({ type: 'stream_event', event: {} }, 250)
    expect(t.lastActivityAt).toBe(250)
    t.noteFrame({ type: 'system', subtype: 'status' }, 300)
    expect(t.lastActivityAt).toBe(300)
    expect(t.openToolCount).toBe(0)
  })

  it('a tool_use opens a call and its tool_result closes it', () => {
    const t = new ClaudeProgressTracker(0)
    t.noteFrame(toolUse('a'), 1)
    t.noteFrame(toolUse('b'), 2)
    expect(t.openToolCount).toBe(2)
    t.noteFrame(toolResult('a'), 3)
    expect(t.openToolCount).toBe(1)
    // A result for a call never seen, or seen twice, changes nothing.
    t.noteFrame(toolResult('zzz'), 4)
    t.noteFrame(toolResult('a'), 5)
    expect(t.openToolCount).toBe(1)
    t.noteFrame(toolResult('b'), 6)
    expect(t.openToolCount).toBe(0)
  })

  it('counts subagents’ calls too', () => {
    const t = new ClaudeProgressTracker(0)
    t.noteFrame(toolUse('root'), 1)
    t.noteFrame(toolUse('sub', { parent_tool_use_id: 'root' }), 2)
    expect(t.openToolCount).toBe(2)
    t.noteFrame(toolResult('sub', { parent_tool_use_id: 'root' }), 3)
    expect(t.openToolCount).toBe(1)
  })

  it('ignores frames without a content array', () => {
    const t = new ClaudeProgressTracker(0)
    t.noteFrame({ type: 'assistant', message: { content: 'plain' } }, 1)
    t.noteFrame({ type: 'user' }, 2)
    expect(t.openToolCount).toBe(0)
    expect(t.lastActivityAt).toBe(2)
  })

  it('reset clears open calls and restarts the clock', () => {
    const t = new ClaudeProgressTracker(0)
    t.noteFrame(toolUse('a'), 10)
    t.reset(500)
    expect(t.openToolCount).toBe(0)
    expect(t.lastActivityAt).toBe(500)
  })
})
