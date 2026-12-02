/**
 * @vitest-environment node
 *
 * The store key a transcript_mirror frame's path maps to, matching the Agent
 * SDK's SessionStore layout.
 */
import { describe, expect, it } from 'vitest'
import { localPathForKey, storeKeyForPath } from '../session-store-mirror'

describe('storeKeyForPath', () => {
  it('maps a main transcript to project and session', () => {
    expect(storeKeyForPath('/Users/me/.claude/projects/-Users-me-app/abc-123.jsonl')).toEqual({
      projectKey: '-Users-me-app',
      sessionId: 'abc-123'
    })
  })

  it('keeps the rest of a subagent path as the subpath', () => {
    expect(
      storeKeyForPath('/Users/me/.claude/projects/-Users-me-app/abc-123/subagents/agent-x.jsonl')
    ).toEqual({ projectKey: '-Users-me-app', sessionId: 'abc-123', subpath: 'subagents/agent-x' })
  })

  it('handles Windows separators', () => {
    expect(storeKeyForPath('C:\\Users\\me\\.claude\\projects\\C--app\\abc.jsonl')).toEqual({
      projectKey: 'C--app',
      sessionId: 'abc'
    })
  })

  it('returns null outside a projects folder', () => {
    expect(storeKeyForPath('/tmp/abc.jsonl')).toBeNull()
  })
})

describe('localPathForKey', () => {
  const root = '/home/me/.claude/projects'

  it('is the inverse of storeKeyForPath', () => {
    const main = `${root}/-app/abc.jsonl`
    const sub = `${root}/-app/abc/subagents/agent-x.jsonl`
    expect(localPathForKey(storeKeyForPath(main)!, root)).toBe(main)
    expect(localPathForKey(storeKeyForPath(sub)!, root)).toBe(sub)
  })

  it('refuses keys that would leave the projects folder', () => {
    expect(localPathForKey({ projectKey: '..', sessionId: 'abc' }, root)).toBeNull()
    expect(localPathForKey({ projectKey: '-app', sessionId: '../../x' }, root)).toBeNull()
    expect(localPathForKey({ projectKey: '-app', sessionId: 'abc', subpath: 'a/../../b' }, root)).toBeNull()
    expect(localPathForKey({ projectKey: '-app', sessionId: 'abc', subpath: '' }, root)).toBeNull()
  })
})
