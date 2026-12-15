/**
 * The Chat / Code tab shines while one of its threads has an unread reply. A hidden
 * thread has no row to open, so one that gets a reply is unhidden.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { EMPTY_SESSION_STATE, useSessionStore } from '../../../stores/session-store'
import type { ChatMessage } from '../../../../../shared/types'
import { ModeToggle } from '../ModeToggle'

const reply = {
  role: 'assistant',
  content: [{ type: 'text', text: 'Here is the recap.' }]
} as unknown as ChatMessage

function seedUnreadReply(hiddenSessionIds: string[]): void {
  useSessionStore.setState({
    sessions: {
      's-1': {
        ...EMPTY_SESSION_STATE,
        cwd: '/d/phone-chats',
        needsAttention: true,
        messages: [reply]
      }
    },
    hiddenSessionIds
  })
}

let initial: ReturnType<typeof useSessionStore.getState>
beforeEach(() => {
  initial = useSessionStore.getState()
  ;(window as unknown as { api: unknown }).api = { saveSessionConfig: vi.fn() }
})
afterEach(() => {
  cleanup()
  useSessionStore.setState(initial, true)
})

describe('ModeToggle shine', () => {
  it('shines for a visible thread with an unread reply', () => {
    seedUnreadReply([])
    render(<ModeToggle appMode="chat" onSetAppMode={() => {}} activeSessionId={null} />)

    expect(screen.getByTestId('Sidebar.mode.code').getAttribute('data-shine')).toBe('true')
  })

  it('does not shine the tab that is already open', () => {
    seedUnreadReply([])
    render(<ModeToggle appMode="code" onSetAppMode={() => {}} activeSessionId={null} />)

    expect(screen.getByTestId('Sidebar.mode.code').getAttribute('data-shine')).toBe('false')
  })

  it('unhides a hidden thread with an unread reply, so its row shows to be read', () => {
    seedUnreadReply(['s-1', 's-other'])
    render(<ModeToggle appMode="chat" onSetAppMode={() => {}} activeSessionId={null} />)

    expect(useSessionStore.getState().hiddenSessionIds).toEqual(['s-other'])
    expect(screen.getByTestId('Sidebar.mode.code').getAttribute('data-shine')).toBe('true')
  })

  it('leaves a hidden thread hidden while it has nothing new', () => {
    seedUnreadReply(['s-1'])
    useSessionStore.setState((s) => ({
      sessions: { 's-1': { ...s.sessions['s-1'], needsAttention: false } }
    }))
    render(<ModeToggle appMode="chat" onSetAppMode={() => {}} activeSessionId={null} />)

    expect(useSessionStore.getState().hiddenSessionIds).toEqual(['s-1'])
  })
})
