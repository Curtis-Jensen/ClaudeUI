import { useEffect, useRef } from 'react'
import type { ChatMessage } from '../../../../shared/types'
import {
  enqueueSpeech,
  getSpeakScope,
  isSpeakingEnabled,
  prepareSpeech,
  stopSpeaking
} from './kokoro-speaker'
import { speakLog as log } from './speak-log'
import { watchForSilence } from './speak-watchdog'

export const SPEAK_UNREACHABLE_EVENT = 'claudeui:speak-unreachable'

function textOf(message: ChatMessage): string {
  return message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
}

type Watch = {
  sessionId: string | null
  isRunning: boolean
  /** Only replies that arrive after a turn started are read; opening a chat reads nothing. */
  armed: boolean
  /**
   * The chat already had messages when it came into view, so `seen` is a real baseline and a
   * closing reply that is not in it is new, even if no running turn was ever observed (a turn
   * that starts and ends inside one render never flips `isRunning`).
   */
  hadMessages: boolean
  /**
   * When the chat came into view. A transcript still loading from disk arrives after this with
   * empty `messages` before it; whatever is older than this is history, not a new reply.
   */
  switchedAt: number
  /** Messages already read, or that were there before the turn began. */
  seen: Set<string>
}

/** Ids of the messages that were written before `since`: what a late-loading transcript brings. */
function idsBefore(messages: readonly ChatMessage[], since: number): string[] {
  return messages.filter((m) => m.timestamp < since).map((m) => m.id)
}

function say(message: ChatMessage): void {
  log('reading reply', { id: message.id, chars: textOf(message).length })
  void enqueueSpeech(textOf(message), { key: message.id }).then((reached) => {
    log('reply finished', { id: message.id, reached })
    if (!reached) window.dispatchEvent(new Event(SPEAK_UNREACHABLE_EVENT))
  })
}

/**
 * Reads replies aloud on its own, while reading is on (it is by default). What it reads
 * depends on the scope: only the closing summary of a turn (the default), or every reply as
 * soon as it is finished, the short check-ins between tool calls included. A new turn, or
 * another session coming into view, goes quiet.
 */
export function useSpeakReplies(
  sessionId: string | null,
  messages: readonly ChatMessage[],
  isRunning: boolean
): void {
  const watch = useRef<Watch>({
    sessionId,
    isRunning,
    armed: false,
    hadMessages: messages.length > 0,
    switchedAt: Date.now(),
    seen: new Set(messages.map((m) => m.id))
  })

  useEffect(() => {
    let current = watch.current
    if (current.sessionId !== sessionId) {
      log('session changed, going quiet', { from: current.sessionId, to: sessionId, isRunning })
      stopSpeaking()
      // A new chat gets its id after the first send, so its first turn is already running here.
      const firstTurnOfNewChat = current.sessionId === null && isRunning
      watch.current = {
        sessionId,
        isRunning,
        armed: firstTurnOfNewChat,
        hadMessages: messages.length > 0,
        switchedAt: Date.now(),
        seen: new Set(messages.map((m) => m.id))
      }
      return
    }
    if (!current.hadMessages && messages.length > 0) {
      // The chat came into view empty and its transcript has just loaded: that is the baseline.
      log('transcript loaded after the switch, taking it as the baseline', {
        messages: messages.length
      })
      for (const id of idsBefore(messages, current.switchedAt)) current.seen.add(id)
      current.hadMessages = true
    }
    const wasRunning = current.isRunning
    if (isRunning && !wasRunning) {
      log('turn started, armed', { messages: messages.length })
      stopSpeaking()
      current = { ...current, armed: true, seen: new Set(messages.map((m) => m.id)) }
      watch.current = current
    }
    current.isRunning = isRunning
    const enabled = isSpeakingEnabled()
    const scope = getSpeakScope()
    // The closing reply is found by what is new since the baseline, not by watching `isRunning`
    // flip, so a turn that started and ended between two renders is still read.
    const readsFinal = scope === 'final' && (current.armed || current.hadMessages)
    if (!current.armed && !readsFinal) {
      if (wasRunning !== isRunning) log('not armed, ignoring', { wasRunning, isRunning })
      return
    }

    if (scope === 'final') {
      // Only once the turn is over: the last new reply with words in it is the summary.
      if (isRunning) return
      if (!wasRunning && messages.every((m) => current.seen.has(m.id))) return
      log('turn ended', {
        enabled,
        scope,
        wasRunning,
        messages: messages.length,
        seen: current.seen.size
      })
      let summary: ChatMessage | null = null
      for (let i = messages.length - 1; i >= 0 && !summary; i--) {
        const message = messages[i]
        if (current.seen.has(message.id)) break
        if (message.role === 'assistant' && textOf(message).trim()) summary = message
      }
      for (const message of messages) current.seen.add(message.id)
      if (summary && enabled) say(summary)
      else log('nothing to read', { foundSummary: summary !== null, enabled })
      return
    }

    // Unread replies are at the end; stop at the first message already accounted for.
    const unread: ChatMessage[] = []
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i]
      if (current.seen.has(message.id)) break
      if (message.role !== 'assistant') continue
      if (i === messages.length - 1 && isRunning) continue
      unread.push(message)
    }
    for (const message of unread.reverse()) {
      current.seen.add(message.id)
      if (enabled && textOf(message)) say(message)
    }
  }, [sessionId, messages, isRunning])

  // A second, independent check on the above: it does not depend on `armed`, so it also
  // notices a reply the main logic never even considered.
  const judged = useRef<{
    sessionId: string | null
    ids: Set<string>
    loaded: boolean
    switchedAt: number
  } | null>(null)
  const cancelWatch = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (judged.current?.sessionId !== sessionId) {
      // Opening a chat is not a reply arriving: whatever is there already is not judged.
      cancelWatch.current?.()
      cancelWatch.current = null
      judged.current = {
        sessionId,
        ids: new Set(messages.map((m) => m.id)),
        loaded: messages.length > 0,
        switchedAt: Date.now()
      }
      return
    }
    if (!judged.current.loaded && messages.length > 0) {
      // Opened empty, transcript loaded since: the old replies in it were not just said.
      for (const id of idsBefore(messages, judged.current.switchedAt)) judged.current.ids.add(id)
      judged.current.loaded = true
    }
    if (isRunning) {
      cancelWatch.current?.()
      cancelWatch.current = null
      return
    }
    // The reply that closes the turn: the last assistant message with words, after the last user one.
    let reply: ChatMessage | null = null
    for (let i = messages.length - 1; i >= 0 && !reply; i--) {
      if (messages[i].role === 'user') break
      if (messages[i].role === 'assistant' && textOf(messages[i]).trim()) reply = messages[i]
    }
    if (!reply || judged.current.ids.has(reply.id)) return
    judged.current.ids.add(reply.id)
    const spoken = prepareSpeech(textOf(reply))
    if (!isSpeakingEnabled() || !spoken) return
    cancelWatch.current?.()
    cancelWatch.current = watchForSilence(reply.id, spoken.length)
  }, [sessionId, messages, isRunning])

  useEffect(() => () => cancelWatch.current?.(), [])
}
