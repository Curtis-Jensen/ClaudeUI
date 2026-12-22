/** A grid of common emojis plus a box to type or paste any other one, shown inside a context menu. */

const EMOJIS = [
  '📁',
  '⭐',
  '🔥',
  '💼',
  '🏠',
  '🎮',
  '🎵',
  '🎨',
  '🧪',
  '🚀',
  '🐛',
  '📚',
  '💡',
  '🛠️',
  '📦',
  '🌱',
  '🔒',
  '❤️'
]

/** The first user-perceived character (an emoji with its joiners and skin tone is one), or '' for blank. */
function firstGrapheme(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) return ''
  const first = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    .segment(trimmed)
    [Symbol.iterator]()
    .next()
  return first.done ? '' : first.value.segment
}

/** The emoji a title starts with, or '' when it starts with anything else. */
export function leadingEmoji(title: string): string {
  const first = firstGrapheme(title)
  return /^\p{Extended_Pictographic}/u.test(first) ? first : ''
}

/** The title with its leading emoji swapped for `emoji` (blank removes it). */
export function withLeadingEmoji(title: string, emoji: string): string {
  const current = leadingEmoji(title)
  const rest = (current ? title.trimStart().slice(current.length) : title).trim()
  const one = firstGrapheme(emoji)
  return one ? `${one} ${rest}`.trim() : rest
}

export function EmojiPicker({
  testIdPrefix,
  onPick
}: {
  /** Prefix for the choices' and input's test ids, e.g. "ProjectFolder". */
  testIdPrefix: string
  onPick: (emoji: string) => void
}): React.JSX.Element {
  return (
    <div className="px-3 py-1.5">
      <div className="grid grid-cols-6 gap-1">
        {EMOJIS.map((e) => (
          <button
            key={e}
            type="button"
            data-testid={`${testIdPrefix}.emojiChoice`}
            className="text-[16px] leading-none p-1 rounded hover:bg-bg-hover cursor-default"
            onClick={() => onPick(e)}
          >
            {e}
          </button>
        ))}
      </div>
      <input
        data-testid={`${testIdPrefix}.emojiInput`}
        placeholder="Or type / paste one"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.currentTarget.value.trim()) onPick(e.currentTarget.value)
        }}
        className="mt-1.5 w-full bg-transparent border-b border-accent text-[12px] text-text-primary outline-none placeholder:text-text-muted/50"
      />
    </div>
  )
}
