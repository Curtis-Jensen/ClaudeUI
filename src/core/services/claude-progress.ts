/**
 * Liveness facts for a Claude session's stall monitor (stall-monitor.ts): when
 * the engine last sent anything, and how many tool calls are still open.
 *
 * Fed from every inbound frame as it is read off the wire (`onInboundFrame`), so
 * it sees subagents' frames too. A `tool_use` block in an `assistant` frame opens
 * a call; the `tool_result` block in a later `user` frame closes it. A call whose
 * result never arrives (the process died mid-tool) stays open until `reset()`,
 * which is the point: an open call gets the longer silence allowance.
 */
export class ClaudeProgressTracker {
  private lastActivity: number
  private readonly openTools = new Set<string>()

  constructor(now: number = Date.now()) {
    this.lastActivity = now
  }

  /** Read one inbound frame: any frame is activity; tool_use / tool_result move the open set. */
  noteFrame(frame: Record<string, unknown>, now: number = Date.now()): void {
    this.lastActivity = now
    if (frame.type !== 'assistant' && frame.type !== 'user') return
    const content = (frame.message as { content?: unknown } | undefined)?.content
    if (!Array.isArray(content)) return
    for (const block of content) {
      const b = block as { type?: string; id?: unknown; tool_use_id?: unknown }
      if (frame.type === 'assistant' && b?.type === 'tool_use' && typeof b.id === 'string') {
        this.openTools.add(b.id)
      } else if (
        frame.type === 'user' &&
        b?.type === 'tool_result' &&
        typeof b.tool_use_id === 'string'
      ) {
        this.openTools.delete(b.tool_use_id)
      }
    }
  }

  /** A turn starts or ends: nothing is open, and the silence clock restarts. */
  reset(now: number = Date.now()): void {
    this.lastActivity = now
    this.openTools.clear()
  }

  get lastActivityAt(): number {
    return this.lastActivity
  }

  get openToolCount(): number {
    return this.openTools.size
  }
}
