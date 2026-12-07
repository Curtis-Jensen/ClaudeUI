import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ BrowserWindow: class {} }))

import { looksLikeGame, parsePublishedLines, rebuildFromLines } from '../artifact-gallery'

describe('looksLikeGame', () => {
  it('spots a game by its loop and its words', () => {
    const html =
      '<canvas></canvas><script>requestAnimationFrame(tick); addEventListener("keydown", f); score += 1'
    expect(looksLikeGame(html, 'Abduction Night')).toBe(true)
  })

  it('leaves a report with a chart alone', () => {
    const html = '<canvas id="chart"></canvas><h2>Why daily task reminders stopped</h2>'
    expect(looksLikeGame(html, 'Task Reminder Outage')).toBe(false)
  })
})

const line = (entry: object): string => JSON.stringify(entry)

describe('parsePublishedLines', () => {
  it('reads a publish from an Artifact tool result', () => {
    const found = parsePublishedLines([
      line({
        type: 'user',
        sessionId: 's1',
        cwd: '/Users/me/game',
        timestamp: '2026-12-04T10:00:00.000Z',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 't1',
              content:
                'Published /Users/me/game/index.html at https://claude.ai/artifact/AbC123_-x\nSubscribed.'
            }
          ]
        }
      })
    ])
    expect(found).toEqual([
      {
        path: '/Users/me/game/index.html',
        url: 'https://claude.ai/artifact/AbC123_-x',
        sessionId: 's1',
        cwd: '/Users/me/game',
        publishedAt: Date.parse('2026-12-04T10:00:00.000Z')
      }
    ])
  })

  it('ignores a tool result that only quotes a publish, like a file read back', () => {
    const found = parsePublishedLines([
      line({
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              content: "1\tconst s = 'Published /a.html at https://claude.ai/artifact/x'"
            }
          ]
        }
      })
    ])
    expect(found).toEqual([])
  })

  it('ignores the same words typed in a chat message', () => {
    const found = parsePublishedLines([
      line({
        type: 'assistant',
        message: {
          content: [{ type: 'text', text: 'Published /a.html at https://claude.ai/artifact/x' }]
        }
      })
    ])
    expect(found).toEqual([])
  })
})

describe('rebuildFromLines', () => {
  const use = (name: string, input: object): string =>
    line({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } })
  const path = '/tmp/x/game.html'

  it('applies later edits to the latest write', () => {
    const text = rebuildFromLines(
      [
        use('Write', { file_path: path, content: 'old page' }),
        use('Write', { file_path: path, content: '<title>X</title> y y' }),
        use('Edit', { file_path: path, old_string: 'X', new_string: 'Game' }),
        use('Edit', { file_path: path, old_string: 'y', new_string: 'z', replace_all: true }),
        use('Edit', { file_path: '/tmp/other.html', old_string: 'z', new_string: 'q' })
      ],
      path
    )
    expect(text).toBe('<title>Game</title> z z')
  })

  it('gives null when the chat only edited the file', () => {
    expect(
      rebuildFromLines([use('Edit', { file_path: path, old_string: 'a', new_string: 'b' })], path)
    ).toBeNull()
  })
})
