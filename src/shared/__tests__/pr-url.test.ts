/**
 * @vitest-environment node
 *
 * A thread's pull request is the last one its conversation mentions, not the
 * branch its folder has checked out.
 */
import { describe, expect, it } from 'vitest'
import { isPrUrl, lastPrUrl, prUrls } from '../pr-url'
import type { ChatMessage } from '../types'

const A = 'https://github.com/JobNimbus/jobnimbus-frontend/pull/3797'
const B = 'https://github.com/wellofspirit/claudeui/pull/174'

function msg(role: ChatMessage['role'], content: ChatMessage['content']): ChatMessage {
  return { role, content, timestamp: 0 } as ChatMessage
}

describe('lastPrUrl', () => {
  it('is null when the thread never mentions a pull request', () => {
    expect(lastPrUrl(undefined)).toBeNull()
    expect(lastPrUrl([msg('user', [{ type: 'text', text: 'see https://github.com/a/b' }])])).toBe(
      null
    )
  })

  it('takes the last link, across messages and within one text', () => {
    const messages = [
      msg('user', [{ type: 'text', text: `look at ${A}` }]),
      msg('assistant', [{ type: 'text', text: `first ${A}, then [this one](${B}).` }])
    ]
    expect(lastPrUrl(messages)).toBe(B)
  })

  it('finds the link `gh pr create` printed in a tool result', () => {
    const messages = [
      msg('user', [{ type: 'text', text: `older ${B}` }]),
      msg('assistant', [
        {
          type: 'tool_use',
          toolUseId: 't1',
          toolName: 'Bash',
          toolInput: { command: 'gh pr create' }
        },
        { type: 'tool_result', toolUseId: 't1', toolResult: `${A}\n` }
      ])
    ]
    expect(lastPrUrl(messages)).toBe(A)
  })

  it('finds a link in a tool input', () => {
    const messages = [
      msg('assistant', [
        {
          type: 'tool_use',
          toolUseId: 't1',
          toolName: 'Bash',
          toolInput: { command: `gh pr view ${A}` }
        }
      ])
    ]
    expect(lastPrUrl(messages)).toBe(A)
  })
})

describe('prUrls', () => {
  it('lists every PR once, most recently mentioned first', () => {
    const messages = [
      msg('user', [{ type: 'text', text: `start with ${A}` }]),
      msg('assistant', [{ type: 'text', text: `then ${B}` }]),
      msg('user', [{ type: 'text', text: `back to ${A.replace('JobNimbus', 'jobnimbus')}` }])
    ]
    expect(prUrls(messages)).toEqual([A.replace('JobNimbus', 'jobnimbus'), B])
  })

  it('is empty when the thread never mentions a pull request', () => {
    expect(prUrls(undefined)).toEqual([])
    expect(prUrls([msg('user', [{ type: 'text', text: 'nothing here' }])])).toEqual([])
  })
})

describe('isPrUrl', () => {
  it('accepts only a whole pull request URL', () => {
    expect(isPrUrl(A)).toBe(true)
    expect(isPrUrl(`${A} --web`)).toBe(false)
    expect(isPrUrl('--repo=x')).toBe(false)
    expect(isPrUrl('https://github.com/a/b/issues/1')).toBe(false)
    expect(isPrUrl(42)).toBe(false)
  })
})
