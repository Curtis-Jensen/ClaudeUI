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

// One model call at a time, so a first launch with many projects doesn't fire them all at once.
// A project is asked about once per app run (a failed answer waits for the next run).
const asked = new Set<string>()
let queue: Promise<void> = Promise.resolve()

/**
 * Ask the title model for an emoji that fits the project, from its name and a few
 * chat titles. Skipped when the project already has an entry or was asked about
 * this run, unless `force`; a failed or emoji-less answer leaves no entry.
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
  queue = queue.then(async () => {
    try {
      const title = await window.api.generateTitle(text)
      const emoji = title ? firstGrapheme(title) : ''
      // generateTitle falls back to 💬 when the model gave no emoji; that says nothing about the project.
      if (/^\p{Extended_Pictographic}/u.test(emoji) && emoji !== '💬') setProjectEmoji(key, emoji)
    } catch (err) {
      window.api?.logError('ProjectEmoji', `failed for ${key}: ${err}`)
    }
  })
}

/** Test seam: forget the emojis and re-read storage. */
export function resetProjectEmojisForTests(): void {
  emojis = load()
  asked.clear()
  for (const listener of listeners) listener()
}
