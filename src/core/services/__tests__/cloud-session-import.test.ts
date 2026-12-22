import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'

const home = vi.hoisted(() => {
  const { mkdtempSync } = require('fs') as typeof import('fs')

  const { join } = require('path') as typeof import('path')

  const { tmpdir } = require('os') as typeof import('os')
  return mkdtempSync(join(tmpdir(), 'cloud-import-'))
})
vi.mock('os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('os')>()
  return { ...actual, homedir: () => home, default: { ...actual, homedir: () => home } }
})
const token = vi.hoisted(() => ({ value: 'tok' as string | null }))
vi.mock('../usage-fetcher', () => ({
  getCliUserAgent: () => 'claude-code/test',
  usageFetcher: { activeAccessToken: async () => token.value }
}))
const hidden = vi.hoisted(() => ({ ids: [] as string[] }))
vi.mock('../ui-config', () => ({
  loadSessionConfig: () => ({ hiddenSessions: hidden.ids }),
  saveSessionConfig: vi.fn((c: { hiddenSessions: string[] }) => {
    hidden.ids = c.hiddenSessions
  })
}))
const emitEvent = vi.hoisted(() => vi.fn())
vi.mock('../sync-host', () => ({ emitEvent }))

import { CloudSessionImport } from '../cloud-session-import'

let cloudSessionImport: CloudSessionImport

const CLOUD_ID = 'cse_phone'
const LOCAL_ID = '11111111-2222-3333-4444-555555555555'
const projectDir = path.join(
  home,
  '.claude',
  'projects',
  path.join(home, 'Tools', 'claude-chat', 'phone-chats').replace(/[^A-Za-z0-9]/g, '-')
)
const transcript = path.join(projectDir, `${LOCAL_ID}.jsonl`)
const statePath = path.join(home, '.claude', 'ui', 'cloud-imports.json')

function lines(): Array<Record<string, unknown>> {
  return fs
    .readFileSync(transcript, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>)
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

const fetchMock = vi.fn<typeof fetch>()

beforeEach(() => {
  token.value = 'tok'
  hidden.ids = []
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true })
  fs.mkdirSync(projectDir, { recursive: true })
  fs.mkdirSync(path.dirname(statePath), { recursive: true })
  fs.writeFileSync(
    statePath,
    JSON.stringify({ [CLOUD_ID]: { localId: LOCAL_ID, lastEventAt: 't1' } })
  )
  fs.writeFileSync(
    transcript,
    JSON.stringify({ type: 'assistant', uuid: 'a1', message: { content: 'hi' } }) + '\n'
  )
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  cloudSessionImport = new CloudSessionImport()
  vi.spyOn(cloudSessionImport, 'pollFast').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('sending into an imported phone chat', () => {
  it('leaves any other chat alone', async () => {
    expect(await cloudSessionImport.sendMessage('some-local-chat', 'hello')).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('posts the message to the cloud session, writes it locally at once and polls faster', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { data: { results: [{ sequence_num: 7 }] } }))

    expect(await cloudSessionImport.sendMessage(LOCAL_ID, 'hello phone')).toBe(true)

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`https://api.anthropic.com/v1/code/sessions/${CLOUD_ID}/events`)
    expect(init?.method).toBe('POST')
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tok')
    const payload = (
      JSON.parse(String(init?.body)) as { events: Array<{ payload: Record<string, unknown> }> }
    ).events[0].payload
    expect(payload).toMatchObject({
      session_id: CLOUD_ID,
      type: 'user',
      parent_tool_use_id: null,
      message: { role: 'user', content: 'hello phone' }
    })

    const written = lines().at(-1)
    expect(written).toMatchObject({
      type: 'user',
      userType: 'external',
      uuid: payload.uuid,
      parentUuid: 'a1',
      sessionId: LOCAL_ID,
      message: { role: 'user', content: 'hello phone' }
    })
    expect(cloudSessionImport.pollFast).toHaveBeenCalled()
  })

  it('does not write the echo of a sent message twice when the import brings it back', async () => {
    fetchMock.mockResolvedValueOnce(json(201, {}))
    await cloudSessionImport.sendMessage(LOCAL_ID, 'hello phone')
    const sent = lines().at(-1)!

    fetchMock
      .mockResolvedValueOnce(
        json(200, {
          data: [
            {
              id: CLOUD_ID,
              last_event_at: 't2',
              config: {
                sources: [{ type: 'git_repository', url: 'https://github.com/Curtis-Jensen/phone-chats' }]
              }
            }
          ]
        })
      )
      .mockResolvedValueOnce(
        json(200, {
          data: [
            {
              payload: {
                type: 'user',
                uuid: sent.uuid,
                message: { role: 'user', content: 'hello phone' }
              }
            },
            {
              payload: { type: 'assistant', uuid: 'a2', message: { content: 'hi from the cloud' } }
            }
          ]
        })
      )
    await cloudSessionImport.importOnce()

    expect(lines().map((l) => l.uuid)).toEqual(['a1', sent.uuid, 'a2'])
  })

  it('says a 403 refusal plainly and writes nothing', async () => {
    fetchMock.mockResolvedValueOnce(json(403, { error: { message: 'device not trusted' } }))

    await expect(cloudSessionImport.sendMessage(LOCAL_ID, 'hello')).rejects.toThrow(
      /did not reach the phone chat: claude\.ai refused it \(403\).*device not trusted/
    )
    expect(lines()).toHaveLength(1)
    expect(cloudSessionImport.pollFast).not.toHaveBeenCalled()
  })

  it('says a network failure plainly', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
    await expect(cloudSessionImport.sendMessage(LOCAL_ID, 'hello')).rejects.toThrow(
      'Could not reach claude.ai to send to the phone chat: fetch failed'
    )
  })

  it('sends images and PDFs as blocks ahead of the text, and writes them locally too', async () => {
    fetchMock.mockResolvedValueOnce(json(201, {}))

    await cloudSessionImport.sendMessage(LOCAL_ID, 'what is this?', [
      { mediaType: 'image/png', base64Data: 'aW1n', fileName: 'board.png' },
      { mediaType: 'application/pdf', base64Data: 'cGRm' }
    ])

    const expected = [
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aW1n' } },
      {
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: 'cGRm' }
      },
      { type: 'text', text: 'what is this?' }
    ]
    const payload = (
      JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as {
        events: Array<{ payload: { message: { content: unknown } } }>
      }
    ).events[0].payload
    expect(payload.message.content).toEqual(expected)
    expect(lines().at(-1)).toMatchObject({ message: { role: 'user', content: expected } })
  })

  it('sends an image with no text as the image alone', async () => {
    fetchMock.mockResolvedValueOnce(json(201, {}))
    await cloudSessionImport.sendMessage(LOCAL_ID, '', [
      { mediaType: 'image/jpeg', base64Data: 'anBn' }
    ])
    expect(lines().at(-1)).toMatchObject({
      message: {
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'anBn' } }
        ]
      }
    })
  })

  it('refuses a signed-out account before sending anything', async () => {
    token.value = null
    await expect(cloudSessionImport.sendMessage(LOCAL_ID, 'hello')).rejects.toThrow(/Not signed in/)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('importing phone chats', () => {
  it('marks user entries external, in new imports and in transcripts imported before', async () => {
    fs.appendFileSync(
      transcript,
      JSON.stringify({ type: 'user', uuid: 'u0', message: { content: 'old' } }) + '\n'
    )
    fetchMock
      .mockResolvedValueOnce(
        json(200, {
          data: [
            {
              id: CLOUD_ID,
              last_event_at: 't2',
              config: {
                sources: [{ type: 'git_repository', url: 'https://github.com/Curtis-Jensen/phone-chats.git' }]
              }
            }
          ]
        })
      )
      .mockResolvedValueOnce(
        json(200, {
          data: [{ payload: { type: 'user', uuid: 'u1', message: { content: 'new' } } }]
        })
      )

    await cloudSessionImport.importOnce()

    const users = lines().filter((l) => l.type === 'user')
    expect(users.map((u) => [u.uuid, u.userType])).toEqual([
      ['u0', 'external'],
      ['u1', 'external']
    ])
  })

  it("brings in chats on the user's other repos, but not other people's or archived ones", async () => {
    const session = (id: string, url: string, status?: string) => ({
      id,
      title: id,
      last_event_at: 't1',
      session_status: status,
      config: { sources: [{ type: 'git_repository', url }] }
    })
    fetchMock
      .mockResolvedValueOnce(
        json(200, {
          data: [
            session(CLOUD_ID, 'https://github.com/Curtis-Jensen/phone-chats.git'),
            session('cse_runner', 'https://github.com/Curtis-Jensen/endless-runner'),
            session('cse_work', 'https://github.com/JobNimbus/jobnimbus-frontend'),
            session('cse_old', 'https://github.com/Curtis-Jensen/old-game', 'archived')
          ]
        })
      )
      .mockResolvedValueOnce(json(200, { data: [] }))

    await cloudSessionImport.importOnce()

    const urls = fetchMock.mock.calls.map(([u]) => String(u))
    expect(urls).toHaveLength(2)
    expect(urls[1]).toContain('/cse_runner/teleport-events')
    const state = JSON.parse(fs.readFileSync(statePath, 'utf8')) as Record<string, unknown>
    expect(Object.keys(state).sort()).toEqual([CLOUD_ID, 'cse_runner'])
  })
})

describe('hiding a phone chat', () => {
  const listed = () =>
    json(200, {
      data: [
        {
          id: CLOUD_ID,
          last_event_at: 't2',
          config: {
            sources: [{ type: 'git_repository', url: 'https://github.com/Curtis-Jensen/phone-chats.git' }]
          }
        }
      ]
    })
  const state = () =>
    JSON.parse(fs.readFileSync(statePath, 'utf8')) as Record<string, { archived?: boolean }>

  it('archives the cloud session once and stops importing it', async () => {
    hidden.ids = [LOCAL_ID]
    fetchMock.mockResolvedValueOnce(listed()).mockResolvedValueOnce(json(200, {}))

    await cloudSessionImport.importOnce()

    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe(`https://api.anthropic.com/v1/code/sessions/${CLOUD_ID}/archive`)
    expect(init?.method).toBe('POST')
    expect(state()[CLOUD_ID].archived).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    fetchMock.mockResolvedValueOnce(listed())
    await cloudSessionImport.importOnce()
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('counts a 409 as already archived', async () => {
    hidden.ids = [LOCAL_ID]
    fetchMock.mockResolvedValueOnce(listed()).mockResolvedValueOnce(json(409, {}))

    await cloudSessionImport.importOnce()

    expect(state()[CLOUD_ID].archived).toBe(true)
  })

  it('retries next poll after a failure and still imports', async () => {
    hidden.ids = [LOCAL_ID]
    fetchMock
      .mockResolvedValueOnce(listed())
      .mockResolvedValueOnce(json(500, {}))
      .mockResolvedValueOnce(json(200, { data: [] }))

    await cloudSessionImport.importOnce()

    expect(state()[CLOUD_ID].archived).toBeUndefined()
    expect(String(fetchMock.mock.calls[2][0])).toContain('/teleport-events')
  })

  it('leaves visible chats alone', async () => {
    fetchMock.mockResolvedValueOnce(listed()).mockResolvedValueOnce(json(200, { data: [] }))

    await cloudSessionImport.importOnce()

    expect(fetchMock.mock.calls.map(([u]) => String(u))).not.toContainEqual(
      expect.stringContaining('/archive')
    )
  })
})

describe('archiving a phone chat on the phone', () => {
  const state = () =>
    JSON.parse(fs.readFileSync(statePath, 'utf8')) as Record<string, { archived?: boolean }>

  beforeEach(() => emitEvent.mockClear())

  it('hides it in the sidebar when the list says archived, and stops importing it', async () => {
    hidden.ids = ['other']
    fetchMock.mockResolvedValueOnce(
      json(200, {
        data: [
          {
            id: CLOUD_ID,
            last_event_at: 't2',
            session_status: 'archived',
            config: {
              sources: [{ type: 'git_repository', url: 'https://github.com/Curtis-Jensen/phone-chats.git' }]
            }
          }
        ]
      })
    )

    await cloudSessionImport.importOnce()

    expect(hidden.ids).toEqual(['other', LOCAL_ID])
    expect(emitEvent).toHaveBeenCalledWith('config:sessions-changed', [
      { hiddenSessions: ['other', LOCAL_ID] }
    ])
    expect(state()[CLOUD_ID].archived).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('looks up a chat missing from the list and hides it when archived', async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, { data: [] }))
      .mockResolvedValueOnce(json(200, { id: CLOUD_ID, session_status: 'archived' }))

    await cloudSessionImport.importOnce()

    expect(String(fetchMock.mock.calls[1][0])).toBe(
      `https://api.anthropic.com/v1/code/sessions/${CLOUD_ID}`
    )
    expect(hidden.ids).toEqual([LOCAL_ID])
  })

  it('leaves a chat alone when it is still active or its lookup fails', async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, { data: [] }))
      .mockResolvedValueOnce(json(200, { id: CLOUD_ID, session_status: 'idle' }))
      .mockResolvedValueOnce(json(200, { data: [] }))
      .mockResolvedValueOnce(json(500, {}))

    await cloudSessionImport.importOnce()
    await cloudSessionImport.importOnce()

    expect(hidden.ids).toEqual([])
    expect(emitEvent).not.toHaveBeenCalled()
    expect(state()[CLOUD_ID].archived).toBeUndefined()
  })
})

describe('polling', () => {
  it('polls every 10 seconds for five minutes after a send, then every three minutes', async () => {
    vi.mocked(cloudSessionImport.pollFast).mockRestore()
    vi.useFakeTimers()
    try {
      const importOnce = vi.spyOn(cloudSessionImport, 'importOnce').mockResolvedValue(0)
      cloudSessionImport.pollFast()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(importOnce).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(290_000)
      expect(importOnce).toHaveBeenCalledTimes(30)
      await vi.advanceTimersByTimeAsync(170_000)
      expect(importOnce).toHaveBeenCalledTimes(30)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(importOnce).toHaveBeenCalledTimes(31)
    } finally {
      vi.useRealTimers()
    }
  })
})
