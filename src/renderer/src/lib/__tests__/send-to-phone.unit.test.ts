import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage } from '../../../../shared/types'

const messages = vi.hoisted(() => ({ list: [] as unknown[] }))
vi.mock('../session-history-load', () => ({ ensureTranscriptLoaded: vi.fn(async () => 'loaded') }))
vi.mock('../../stores/session-store', () => ({
  useSessionStore: { getState: () => ({ sessions: { s1: { messages: messages.list } } }) }
}))

import { conversationTextOf, sendChatToPhone, useSendToPhone } from '../send-to-phone'

const msg = (role: string, ...content: unknown[]): ChatMessage =>
  ({ id: Math.random().toString(), role, content, timestamp: 0 }) as unknown as ChatMessage

describe('conversationTextOf', () => {
  it('labels user and assistant text and leaves tool blocks out', () => {
    const text = conversationTextOf([
      msg('user', { type: 'text', text: 'Make it blue' }),
      msg('assistant', { type: 'tool_use', id: 't', name: 'Edit', input: {} }),
      msg('assistant', { type: 'text', text: 'Done, it is blue.' }),
      msg('system', { type: 'text', text: 'ignored' })
    ])
    expect(text).toBe('User: Make it blue\n\nAssistant: Done, it is blue.')
  })

  it('keeps only the end of a long chat', () => {
    const text = conversationTextOf(
      [
        msg('user', { type: 'text', text: 'old '.repeat(50) }),
        msg('user', { type: 'text', text: 'new' })
      ],
      30
    )
    expect(text).toHaveLength(30)
    expect(text.endsWith('User: new')).toBe(true)
  })
})

describe('sendChatToPhone', () => {
  const sendToPhone = vi.fn()

  beforeEach(() => {
    useSendToPhone.setState({ status: {} })
    sendToPhone.mockReset()
    messages.list = [msg('user', { type: 'text', text: 'hello' })]
    ;(window as unknown as { api: unknown }).api = { sendToPhone, logError: vi.fn() }
  })

  it('sends the title and text to main and records the note', async () => {
    sendToPhone.mockResolvedValue({ sessionId: 'session_x', noteFile: 'chats/n.md' })
    await sendChatToPhone('s1', '🧵 Threads')
    expect(sendToPhone).toHaveBeenCalledWith('🧵 Threads', 'User: hello')
    expect(useSendToPhone.getState().status.s1).toEqual({ state: 'sent', noteFile: 'chats/n.md' })
  })

  it('records a failure with the plain message from main', async () => {
    sendToPhone.mockRejectedValue(
      new Error("Error invoking remote method 'session:send-to-phone': Error: push failed")
    )
    await sendChatToPhone('s1', 'T')
    expect(useSendToPhone.getState().status.s1).toEqual({ state: 'failed', error: 'push failed' })
  })

  it('refuses an empty chat without calling main', async () => {
    messages.list = []
    await sendChatToPhone('s1', 'T')
    expect(sendToPhone).not.toHaveBeenCalled()
    expect(useSendToPhone.getState().status.s1?.state).toBe('failed')
  })
})
