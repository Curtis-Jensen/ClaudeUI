import { create } from 'zustand'
import type { ChatMessage } from '../../../shared/types'
import { useSessionStore } from '../stores/session-store'
import { ensureTranscriptLoaded } from './session-history-load'

/** How much of the chat (its last characters) goes into the handoff note. */
const MAX_CHARS = 40_000
/** How long a finished or failed send stays shown on the sidebar row. */
const SHOW_RESULT_MS = 15_000

/**
 * The chat's user and assistant text, oldest first, each turn labelled, cut to
 * its last `maxChars` characters. Tool calls and results are left out.
 */
export function conversationTextOf(messages: ChatMessage[], maxChars = MAX_CHARS): string {
  const turns: string[] = []
  let total = 0
  for (let i = messages.length - 1; i >= 0 && total < maxChars; i--) {
    const msg = messages[i]
    if (msg.role !== 'user' && msg.role !== 'assistant') continue
    const text = msg.content
      .map((b) => (b.type === 'text' ? b.text.trim() : ''))
      .filter(Boolean)
      .join('\n')
    if (!text) continue
    const turn = `${msg.role === 'user' ? 'User' : 'Assistant'}: ${text}`
    turns.unshift(turn)
    total += turn.length + 2
  }
  const all = turns.join('\n\n')
  return all.length > maxChars ? all.slice(-maxChars) : all
}

export type SendToPhoneStatus =
  { state: 'sending' } | { state: 'sent'; noteFile: string } | { state: 'failed'; error: string }

type SendToPhoneState = {
  status: Readonly<Record<string, SendToPhoneStatus>>
  set: (sessionId: string, status: SendToPhoneStatus | null) => void
}

/** Per chat: a "Send to phone" in progress, or its result for a short while. */
export const useSendToPhone = create<SendToPhoneState>((set, get) => ({
  status: {},
  set: (sessionId, status) => {
    const next = { ...get().status }
    if (status) next[sessionId] = status
    else delete next[sessionId]
    set({ status: next })
  }
}))

/**
 * Move the chat to the phone: its text goes to main, which writes and pushes a
 * handoff note and starts a cloud chat that reads it. Progress and the result
 * are kept in {@link useSendToPhone} for the sidebar row to show.
 */
export async function sendChatToPhone(sessionId: string, title: string): Promise<void> {
  const store = useSendToPhone.getState()
  if (store.status[sessionId]?.state === 'sending') return
  store.set(sessionId, { state: 'sending' })
  const clearLater = (): void => {
    setTimeout(() => {
      if (useSendToPhone.getState().status[sessionId]?.state !== 'sending')
        useSendToPhone.getState().set(sessionId, null)
    }, SHOW_RESULT_MS)
  }
  try {
    await ensureTranscriptLoaded(sessionId)
    const messages = useSessionStore.getState().sessions[sessionId]?.messages ?? []
    const text = conversationTextOf(messages)
    if (!text) throw new Error('This chat has no messages to send to the phone.')
    const { noteFile } = await window.api.sendToPhone(title, text)
    useSendToPhone.getState().set(sessionId, { state: 'sent', noteFile })
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    window.api.logError('SendToPhone', `${sessionId}: ${error}`)
    // Electron prefixes errors thrown in main; only the message itself is useful here.
    useSendToPhone.getState().set(sessionId, {
      state: 'failed',
      error: error.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    })
  } finally {
    clearLater()
  }
}
