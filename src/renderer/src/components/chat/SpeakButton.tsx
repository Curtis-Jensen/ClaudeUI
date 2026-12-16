import { useSyncExternalStore } from 'react'
import {
  getSpeakingKey,
  isSpeechPaused,
  pauseSpeech,
  prepareSpeech,
  resumeSpeech,
  skipSpeech,
  speakMessage,
  stopCurrentSpeech,
  subscribeSpeaking
} from '../../lib/speak/kokoro-speaker'
import { useSpeechProgress } from '../../lib/speak/use-speech-progress'
import { SPEAK_UNREACHABLE_EVENT } from '../../lib/speak/use-speak-replies'

const SKIP_SECONDS = 10

function formatTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

const controlClass =
  'flex items-center cursor-pointer rounded-md px-1.5 py-1 text-text-muted transition-colors hover:bg-bg-hover hover:text-text-primary'

/**
 * Plays one message aloud in the local voice; pressed again while it plays, it stops.
 * While it plays, pause and skip buttons appear beside it; the bar to drag is SpeechRail, down
 * the side of the message.
 * The row sticks to the bottom of the chat while its message runs past the screen, so the
 * buttons stay in reach without scrolling to the end of a long reply.
 */
export function SpeakButton({
  messageId,
  text
}: {
  messageId: string
  text: string
}): React.JSX.Element | null {
  const speaking = useSyncExternalStore(subscribeSpeaking, () => getSpeakingKey() === messageId)
  const paused = useSyncExternalStore(subscribeSpeaking, isSpeechPaused) && speaking
  const [progress, refresh] = useSpeechProgress(speaking, paused)
  if (!prepareSpeech(text)) return null

  const onClick = (): void => {
    if (speaking) {
      // Stops this message only: a reply queued behind it is still read.
      stopCurrentSpeech()
      return
    }
    void speakMessage(text, messageId).then((reached) => {
      if (!reached) window.dispatchEvent(new Event(SPEAK_UNREACHABLE_EVENT))
    })
  }

  const skip = (seconds: number): void => {
    skipSpeech(seconds)
    refresh()
  }

  return (
    <div className="sticky bottom-2 z-10 flex items-center gap-2 self-start rounded-lg border border-border bg-bg-primary/95 px-1 py-0.5 leading-5 shadow-sm backdrop-blur">
      <button
        type="button"
        data-testid="MessageBubble.speak"
        data-enter-sends
        aria-pressed={speaking}
        onClick={onClick}
        title={speaking ? 'Stop reading' : 'Read this message aloud'}
        className={`flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[13px] transition-colors cursor-pointer hover:bg-bg-hover ${
          speaking ? 'text-accent' : 'text-text-muted hover:text-text-primary'
        }`}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="currentColor"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {speaking ? (
            <rect x="6" y="6" width="12" height="12" rx="1" />
          ) : (
            <path d="M7 4l13 8-13 8z" />
          )}
        </svg>
        <span>{speaking ? 'Stop' : 'Listen'}</span>
      </button>
      {speaking && progress && (
        <div
          data-testid="MessageBubble.speak.player"
          className="flex items-center gap-1 text-[13px] text-text-muted"
        >
          <button
            type="button"
            data-testid="MessageBubble.speak.pause"
            data-enter-sends
            onClick={paused ? resumeSpeech : pauseSpeech}
            title={paused ? 'Keep reading' : 'Pause'}
            aria-label={paused ? 'Keep reading' : 'Pause'}
            className={controlClass}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
              {paused ? <path d="M7 4l13 8-13 8z" /> : <path d="M6 4h4v16H6zM14 4h4v16h-4z" />}
            </svg>
          </button>
          <button
            type="button"
            data-testid="MessageBubble.speak.back"
            data-enter-sends
            onClick={() => skip(-SKIP_SECONDS)}
            title={`Back ${SKIP_SECONDS} seconds`}
            aria-label={`Back ${SKIP_SECONDS} seconds`}
            className={controlClass}
          >
            −{SKIP_SECONDS}s
          </button>
          <button
            type="button"
            data-testid="MessageBubble.speak.forward"
            data-enter-sends
            onClick={() => skip(SKIP_SECONDS)}
            title={`Forward ${SKIP_SECONDS} seconds`}
            aria-label={`Forward ${SKIP_SECONDS} seconds`}
            className={controlClass}
          >
            +{SKIP_SECONDS}s
          </button>
          <span className="px-1 tabular-nums" data-testid="MessageBubble.speak.time">
            {formatTime(progress.position)} / {formatTime(progress.duration)}
          </span>
        </div>
      )}
    </div>
  )
}
