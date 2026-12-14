import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

vi.mock('../../sdk', () => ({ query: vi.fn() }))
vi.mock('../../sdk/host-token', () => ({ ensureHostTokenFresh: vi.fn() }))
vi.mock('../../sdk/locate', () => ({ locateBunClaude: () => '/bin/false' }))
vi.mock('../claude-session', () => ({ getSdkExecutableOpts: () => ({}) }))

import {
  buildNote,
  cloudPrompt,
  fallbackSections,
  localDate,
  noteFileFor,
  parseCloudSessionId,
  sendToPhone,
  topicSlug,
  type SendToPhoneDeps
} from '../send-to-phone'

const SECTIONS =
  '## Goal\n- g\n\n## What we found or built\n- f\n\n## Decisions\n- d\n\n## Next step\n- n'

let repo: string

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'send-to-phone-'))
})
afterEach(() => {
  fs.rmSync(repo, { recursive: true, force: true })
})

function deps(over: Partial<SendToPhoneDeps> = {}): SendToPhoneDeps & {
  git: ReturnType<typeof vi.fn>
  createCloudSession: ReturnType<typeof vi.fn>
} {
  return {
    repo,
    now: () => new Date(2026, 11, 4, 9, 30),
    summarize: vi.fn(async () => SECTIONS),
    git: vi.fn(async () => ''),
    createCloudSession: vi.fn(async () => 'session_01675snAbCdEfGhIj'),
    ...over
  } as never
}

describe('helpers', () => {
  it('slugs a title, dropping the emoji and punctuation', () => {
    expect(topicSlug('🧵 Threaded conversations!')).toBe('threaded-conversations')
    expect(topicSlug('🚀')).toBe('desktop-chat')
    expect(topicSlug('a'.repeat(80))).toHaveLength(50)
  })

  it('formats the local date', () => {
    expect(localDate(new Date(2026, 0, 5))).toBe('2026-01-05')
  })

  it('picks a note file name not already taken', () => {
    expect(noteFileFor(repo, '2026-12-04', 'Topic')).toBe('chats/2026-12-04-topic.md')
    fs.mkdirSync(path.join(repo, 'chats'))
    fs.writeFileSync(path.join(repo, 'chats/2026-12-04-topic.md'), '')
    expect(noteFileFor(repo, '2026-12-04', 'Topic')).toBe('chats/2026-12-04-topic-2.md')
  })

  it('heads the note with the chat title and source', () => {
    const note = buildNote('🧵 Threads', '2026-12-04', SECTIONS)
    expect(note.startsWith('# Handoff: 🧵 Threads\n\nSource: ClaudeUI desktop chat')).toBe(true)
    expect(note).toContain('## Next step')
  })

  it('keeps the end of the chat when no summary could be made', () => {
    const s = fallbackSections('first line\nlast line')
    for (const h of ['## Goal', '## What we found or built', '## Decisions', '## Next step'])
      expect(s).toContain(h)
    expect(s).toContain('> last line')
  })

  it('asks the cloud chat to read the note, keeping an emoji title as it is', () => {
    expect(cloudPrompt('🧵 Threads', 'chats/x.md')).toBe(
      '🧵 Threads: read chats/x.md, give me a short recap, and ask where to pick up.'
    )
    expect(cloudPrompt('Threads', 'chats/x.md').startsWith('📱 Threads:')).toBe(true)
  })

  it('finds the session id in colored terminal output', () => {
    const out =
      '\x1b[2mCreated cloud session: X\x1b[0m\r\nView: https://claude.ai/code/\x1b[1msession_01675sn7sS4ApbbnH5qS6MXX\x1b[0m?from=cli\r\n'
    expect(parseCloudSessionId(out)).toBe('session_01675sn7sS4ApbbnH5qS6MXX')
    expect(parseCloudSessionId('Creating session…')).toBeNull()
  })
})

describe('sendToPhone', () => {
  it('writes the note, commits and pushes it, then starts the cloud chat', async () => {
    const d = deps()
    const result = await sendToPhone({ title: '🧵 Threads', conversationText: 'User: hi' }, d)

    expect(result).toEqual({
      sessionId: 'session_01675snAbCdEfGhIj',
      noteFile: 'chats/2026-12-04-threads.md'
    })
    const note = fs.readFileSync(path.join(repo, result.noteFile), 'utf8')
    expect(note).toBe(buildNote('🧵 Threads', '2026-12-04', SECTIONS))
    expect(d.git.mock.calls.map((c) => c[0])).toEqual([
      ['add', '--', 'chats/2026-12-04-threads.md'],
      ['commit', '-m', 'Add 🧵 Threads handoff from desktop', '--', 'chats/2026-12-04-threads.md'],
      ['push', 'origin', 'main']
    ])
    expect(d.createCloudSession).toHaveBeenCalledWith(
      '🧵 Threads: read chats/2026-12-04-threads.md, give me a short recap, and ask where to pick up.'
    )
  })

  it('rebases and pushes again when the first push is rejected', async () => {
    const git = vi.fn(async (args: string[]) => {
      if (args[0] === 'push' && git.mock.calls.filter((c) => c[0][0] === 'push').length === 1)
        throw new Error('rejected')
      return ''
    })
    const d = deps({ git })
    await sendToPhone({ title: 'T', conversationText: 'x' }, d)
    expect(git.mock.calls.map((c) => c[0][0])).toEqual(['add', 'commit', 'push', 'pull', 'push'])
    expect(d.createCloudSession).toHaveBeenCalledOnce()
  })

  it('does not start a cloud chat when the push fails, and says where the note is', async () => {
    const d = deps({
      git: vi.fn(async (args: string[]) => {
        if (args[0] === 'push' || args[0] === 'pull') throw new Error('no network')
        return ''
      })
    })
    await expect(sendToPhone({ title: 'T', conversationText: 'x' }, d)).rejects.toThrow(
      /saved to chats\/2026-12-04-t\.md but could not be pushed.*no network/
    )
    expect(d.createCloudSession).not.toHaveBeenCalled()
  })

  it('falls back to the chat text when the summary fails', async () => {
    const d = deps({ summarize: vi.fn(async () => Promise.reject(new Error('down'))) })
    const { noteFile } = await sendToPhone({ title: 'T', conversationText: 'User: keep me' }, d)
    expect(fs.readFileSync(path.join(repo, noteFile), 'utf8')).toContain('> User: keep me')
  })

  it('sends only the end of a long chat to the summary', async () => {
    const summarize = vi.fn(async (_text: string) => SECTIONS)
    await sendToPhone(
      { title: 'T', conversationText: 'a'.repeat(50_000) + 'END' },
      deps({ summarize })
    )
    const sent = summarize.mock.calls[0][0]
    expect(sent).toHaveLength(40_000)
    expect(sent.endsWith('END')).toBe(true)
  })

  it('refuses an empty chat before touching the repo', async () => {
    const d = deps()
    await expect(sendToPhone({ title: 'T', conversationText: '  ' }, d)).rejects.toThrow(
      /no messages/
    )
    expect(d.git).not.toHaveBeenCalled()
    expect(fs.existsSync(path.join(repo, 'chats'))).toBe(false)
  })
})
