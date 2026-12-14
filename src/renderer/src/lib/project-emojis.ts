/**
 * Emojis shown in place of the folder icon on Code-tab project headers.
 *
 * Per client, never replicated, and kept in localStorage like project names,
 * keyed the same way (the project's key, or its cwd when it has none). A project
 * with no entry is given one by the title model the first time its header shows;
 * an empty entry means the user removed it, so the plain folder icon stays and
 * nothing asks again.
 */
import { useSyncExternalStore } from 'react'

const KEY = 'sidebar.projectEmojis'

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

function load(): Readonly<Record<string, string>> {
  try {
    const raw = localStorage.getItem(KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const emojis: Record<string, string> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string') emojis[k] = firstGrapheme(v)
    }
    return emojis
  } catch {
    return {}
  }
}

let emojis: Readonly<Record<string, string>> = load()
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Give a project an emoji (only the first character is kept); blank means "plain folder icon, don't ask again". */
export function setProjectEmoji(key: string, emoji: string): void {
  emojis = { ...emojis, [key]: firstGrapheme(emoji) }
  try {
    localStorage.setItem(KEY, JSON.stringify(emojis))
  } catch {
    /* private window or blocked storage: the emoji lasts for this page only */
  }
  for (const listener of listeners) listener()
}

export function useProjectEmojis(): Readonly<Record<string, string>> {
  return useSyncExternalStore(subscribe, () => emojis)
}

// The title model usually ignores "start with an emoji", so words in the project's
// name, its chats and the model's title pick one instead. First match wins.
const KEYWORD_EMOJIS: readonly (readonly [RegExp, string])[] = [
  [/chess/i, '♟️'],
  [/catan|board ?game|dice/i, '🎲'],
  [/game|unity|platformer|rts|fighter|tetris|pentris/i, '🎮'],
  [/music|song|audio|midi|ace-?step/i, '🎵'],
  [/voice|speech|speak|whisper|kokoro|dictat/i, '🎙️'],
  [/phone|mobile|ios|android/i, '📱'],
  [/budget|ynab|money|finance|paycheck|bank/i, '💰'],
  [/to ?do|task|checklist/i, '✅'],
  [/snow|winter/i, '❄️'],
  [/test|qa\b|spec/i, '🧪'],
  [/bug|debug|fix/i, '🐛'],
  [/backup|archive/i, '💾'],
  [/claude|\bai\b|agent|bot|llm/i, '🤖'],
  [/\bui\b|design|style|theme|blur|background|landing/i, '🎨'],
  [/api|server|backend|endpoint/i, '🔌'],
  [/crm|sales|customer|lead/i, '🤝'],
  [/doc|notes|readme|write|blog/i, '📝'],
  [/data|sql|database|sheet/i, '🗄️'],
  [/web|site|html|browser/i, '🌐'],
  [/prototype|sandbox|scratch|trial|experiment/i, '🧪']
]

const PALETTE = [
  '🚀',
  '🛠️',
  '📦',
  '💡',
  '🌱',
  '⭐',
  '🔥',
  '🧩',
  '⚙️',
  '🪐',
  '🌊',
  '🍀',
  '🦊',
  '🐙',
  '🌵'
]

function keywordEmoji(text: string): string {
  return KEYWORD_EMOJIS.find(([re]) => re.test(text))?.[1] ?? ''
}

/** A steady pick from the palette, so a project with no keyword keeps the same emoji across runs. */
function paletteEmoji(key: string): string {
  let hash = 0
  for (const ch of key) hash = (hash * 31 + ch.charCodeAt(0)) | 0
  return PALETTE[Math.abs(hash) % PALETTE.length]
}

// One model call at a time, so a first launch with many projects doesn't fire them all at once.
// A project is asked about once per app run unless the user asks for a new one.
const asked = new Set<string>()
let queue: Promise<void> = Promise.resolve()

/**
 * Give the project an emoji that fits it: the title model's, when it starts its
 * answer with one, else one matched from words in the name and chat titles, else
 * a palette pick. Skipped when the project already has an entry or was asked
 * about this run, unless `force`, which also never gives back the current one.
 */
export function requestProjectEmoji(
  key: string,
  projectName: string,
  chatTitles: readonly string[],
  force = false
): void {
  if (!force && (asked.has(key) || key in emojis)) return
  asked.add(key)
  const titles = chatTitles.filter(Boolean).slice(0, 8)
  const text =
    `A coding project folder named "${projectName}".` +
    (titles.length ? ` Some chats in it:\n${titles.map((t) => `- ${t}`).join('\n')}` : '')
  const current = emojis[key] ?? ''
  queue = queue.then(async () => {
    let title = ''
    try {
      const answer: unknown = await window.api.generateTitle(text)
      // A host that answers with something other than text (an older server, a stub) gives no title.
      title = typeof answer === 'string' ? answer : ''
    } catch (err) {
      window.api?.logError('ProjectEmoji', `model failed for ${key}: ${err}`)
    }
    const fresh = (e: string): boolean => !!e && (!force || e !== current)
    const first = firstGrapheme(title)
    // generateTitle adds 💬 when the model gave no emoji; that says nothing about the project.
    const fromModel = /^\p{Extended_Pictographic}/u.test(first) && first !== '💬' ? first : ''
    const fromWords = keywordEmoji(`${projectName}\n${title}\n${titles.join('\n')}`)
    let emoji = [fromModel, fromWords, force ? '' : paletteEmoji(key)].find(fresh)
    if (!emoji) {
      const others = PALETTE.filter((e) => e !== current)
      emoji = others[Math.floor(Math.random() * others.length)]
    }
    setProjectEmoji(key, emoji)
  })
}

/** Test seam: forget the emojis and re-read storage. */
export function resetProjectEmojisForTests(): void {
  emojis = load()
  asked.clear()
  for (const listener of listeners) listener()
}
