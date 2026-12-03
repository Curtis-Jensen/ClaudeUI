import { v4 as uuid } from 'uuid'
import { useSessionStore } from '../../stores/session-store'
import {
  getSpeakingKey,
  getSpeakScope,
  isSpeakingEnabled,
  isSpeechActive,
  subscribeSpeaking
} from './kokoro-speaker'
import { recentSpeakLog, speakLog } from './speak-log'

/** A reply that has not started sounding this long after it arrived counts as a missed read-aloud. */
const SILENCE_LIMIT_MS = 25_000

/** Where the repair thread works: this ClaudeUI copy's source. */
const REPAIR_CWD = '/Users/curtisjensen/Tools/claudeui-trial/src'

/** Set once a repair thread has been started, so a failing one cannot start another. */
let repairStarted = false

function repairPrompt(messageId: string, chars: number): string {
  return [
    'ClaudeUI read-aloud missed a reply: reading aloud was on, a finished reply arrived, and nothing',
    `started sounding within ${SILENCE_LIMIT_MS / 1000}s. Message ${messageId}, ${chars} characters, speak scope "${getSpeakScope()}".`,
    'It happens now and then, not every time. Please find out why and fix it.',
    '',
    'Start with src/renderer/src/lib/speak/use-speak-replies.ts (the `armed` gate only opens when a turn is',
    'seen going from idle to running, so a turn that starts and ends inside one render may never arm it)',
    'and kokoro-speaker.ts (enqueueSpeech / sayNow, the queue and the `generation` counter that stop things).',
    'The last read-aloud decisions, oldest first, were:',
    '',
    ...recentSpeakLog().map((line) => `  ${line}`),
    '',
    'The Kokoro server answers on 127.0.0.1:8880 (`~/Tools/voice/start-kokoro.sh`); check it is up before',
    'blaming the app. Fix the root cause. Show changes as Edit diffs, and do not commit.'
  ].join('\n')
}

function startRepairThread(messageId: string, chars: number): void {
  if (repairStarted) return
  repairStarted = true
  const repairId = uuid()
  speakLog('silent reply, starting repair thread', { repairId, messageId })
  window.api.logError('Speak', `reply ${messageId} was never read aloud, starting ${repairId}`)
  useSessionStore.getState().createNewSession(repairId, REPAIR_CWD, false)
  void useSessionStore
    .getState()
    .retrySend(repairId, repairPrompt(messageId, chars))
    .catch((err) => window.api.logError('Speak', `repair thread failed to start: ${err}`))
}

/**
 * Waits for the reply to start sounding. If it never does, while reading aloud is still on and
 * nothing else is being said, hands the problem to a fresh Claude thread. Returns a way to cancel.
 */
export function watchForSilence(messageId: string, chars: number): () => void {
  let heard = getSpeakingKey() === messageId
  const unsubscribe = subscribeSpeaking(() => {
    if (getSpeakingKey() === messageId) heard = true
  })
  const timer = setTimeout(() => {
    unsubscribe()
    // Another reply still being read ahead of this one is a queue, not a miss.
    if (heard || isSpeechActive() || !isSpeakingEnabled()) return
    startRepairThread(messageId, chars)
  }, SILENCE_LIMIT_MS)
  return () => {
    clearTimeout(timer)
    unsubscribe()
  }
}
