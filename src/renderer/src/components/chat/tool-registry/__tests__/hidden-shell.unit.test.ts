/**
 * Unit tests for isHiddenShellCall.
 *
 * The guarantee: chat shows code edits, pictures (diagrams and mockups) and
 * cards that need the person; every other tool call stays hidden.
 */
import { describe, it, expect } from 'vitest'
import { isHiddenShellCall } from '../hidden-shell'
import type { EngineToolMap, ToolKind } from '../../../../../../shared/tool-kinds'

const toolMap = (kind: ToolKind): EngineToolMap =>
  ({ kindOf: () => kind }) as unknown as EngineToolMap

describe('isHiddenShellCall', () => {
  it('shows mermaid diagrams and mockups', () => {
    const mcp = toolMap('mcp')
    expect(isHiddenShellCall(mcp, 'mcp__claude-ui__render_mermaid', undefined, false)).toBe(false)
    expect(isHiddenShellCall(mcp, 'mcp__claude-ui-mockup__create_mockup', undefined, false)).toBe(
      false
    )
    expect(isHiddenShellCall(mcp, 'mcp__claude-ui-mockup__show_mockup', undefined, false)).toBe(
      false
    )
  })

  it('hides other MCP calls and reads', () => {
    expect(isHiddenShellCall(toolMap('mcp'), 'mcp__linear__get_issue', undefined, false)).toBe(true)
    expect(isHiddenShellCall(toolMap('fileRead'), 'Read', undefined, false)).toBe(true)
  })

  it('shows edits, and a command only when it changed files', () => {
    expect(isHiddenShellCall(toolMap('fileEdit'), 'Edit', undefined, false)).toBe(false)
    expect(isHiddenShellCall(toolMap('command'), 'Bash', undefined, false)).toBe(true)
    const changed = {
      fileDiffs: [
        { path: '/a', patch: '', changeType: 'update' as const, additions: 1, deletions: 0 }
      ]
    }
    expect(isHiddenShellCall(toolMap('command'), 'Bash', changed, false)).toBe(false)
  })

  it('always shows a card that needs the person', () => {
    expect(isHiddenShellCall(toolMap('fileRead'), 'Read', undefined, true)).toBe(false)
  })
})
