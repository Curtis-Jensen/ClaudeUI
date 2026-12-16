import { effectiveZoom } from '../effective-zoom'

/**
 * Ties the words the voice says to where they sit on screen, so the bar can follow the line being
 * read and a click on a line can start the voice there. A message's markdown text is shown as
 * paragraphs, list items and headings; each one is found again in the spoken text, in order.
 * Code, tables and the like are not spoken, so they simply find no match and are left out.
 *
 * The spoken text is not what is on screen: emoji are dropped, the "CLUD SAY:" label is not said,
 * some words are respelled ("YNAB" is said "Why nab") and a bare link is said "a link". So blocks
 * are matched letter by letter, ignoring everything but letters and digits, and where the two
 * part ways the matching skips ahead on both sides until they agree again.
 */
export type SpeechAnchor = {
  element: HTMLElement
  start: number
  end: number
  /** Letters of the spoken text tied to the same letter on screen, in order. */
  points?: SpeechPoint[]
}

/** Spoken letter `char` is the letter at `offset` in `node` on screen. */
export type SpeechPoint = { char: number; node: Text; offset: number }

/** A place on the message: `y` pixels down from its top is where the voice is at letter `char`. */
export type SpeechStop = { y: number; char: number }

const TEXT_BLOCKS = ['p', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']
const BLOCK_SELECTOR = TEXT_BLOCKS.map((tag) => `[data-speech-text] ${tag}`).join(', ')
// Inside a block, what is not the block's own words: nested blocks get their own anchor.
const NESTED_SELECTOR = [...TEXT_BLOCKS, 'ul', 'ol', 'pre', 'table', 'blockquote'].join(', ')
const LETTER = /[\p{L}\p{N}]/u
// How many letters from the start of a block are looked for in the spoken text.
const PROBE_LETTERS = 10
// A label the voice skips ("CLUD SAY:") is at most this many words at the start of a block.
const PROBE_WORDS = 4
// After the two sides part ways, how far ahead to look for them to agree again, and on how much.
const RESYNC_LETTERS = 48
const RESYNC_RUN = 4

type Letter = { char: string; at: number }
type ShownLetter = { char: string; node: Text; offset: number; wordStart: boolean }

function spokenLetters(spoken: string): Letter[] {
  const letters: Letter[] = []
  for (let at = 0; at < spoken.length; at++) {
    if (LETTER.test(spoken[at])) letters.push({ char: spoken[at].toLowerCase(), at })
  }
  return letters
}

/** The letters of an element's own words (not its nested blocks), where each one is on screen. */
function shownLetters(element: HTMLElement): ShownLetter[] {
  const letters: ShownLetter[] = []
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let gap = true
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest(NESTED_SELECTOR) !== element) continue
    const data = (node as Text).data
    for (let offset = 0; offset < data.length; offset++) {
      if (!LETTER.test(data[offset])) {
        gap = true
        continue
      }
      letters.push({ char: data[offset].toLowerCase(), node: node as Text, offset, wordStart: gap })
      gap = false
    }
  }
  return letters
}

const joined = (letters: Array<{ char: string }>, from: number, to: number): string =>
  letters
    .slice(from, to)
    .map((letter) => letter.char)
    .join('')

/** Where a block starts in the spoken letters: its first words, or a little after a skipped label. */
function locate(
  shown: ShownLetter[],
  saidKey: string,
  cursor: number
): { i: number; j: number } | null {
  let words = 0
  for (let i = 0; i < shown.length && words < PROBE_WORDS; i++) {
    if (!shown[i].wordStart) continue
    words++
    const probe = joined(shown, i, i + PROBE_LETTERS)
    // A word left on its own at the very end is too short to trust.
    if (i > 0 && probe.length < RESYNC_RUN) break
    const j = saidKey.indexOf(probe, cursor)
    if (j !== -1) return { i, j }
  }
  return null
}

/** The smallest skip on each side after which the next few letters agree again. */
function resync(
  shown: ShownLetter[],
  said: Letter[],
  i: number,
  j: number
): { di: number; dj: number } | null {
  for (let total = 1; total <= RESYNC_LETTERS; total++) {
    for (let di = 0; di <= total; di++) {
      const dj = total - di
      // Near the end of the block fewer letters are left to agree on.
      const run = Math.min(RESYNC_RUN, shown.length - (i + di))
      if (run < 1) continue
      let same = true
      for (let k = 0; k < run && same; k++) {
        same = shown[i + di + k].char === said[j + dj + k]?.char
      }
      if (same) return { di, dj }
    }
  }
  return null
}

/** Walks a block's letters and the spoken letters together from where they first agree. */
function align(shown: ShownLetter[], said: Letter[], i: number, j: number): SpeechPoint[] {
  const points: SpeechPoint[] = []
  while (i < shown.length && j < said.length) {
    if (shown[i].char === said[j].char) {
      points.push({ char: said[j].at, node: shown[i].node, offset: shown[i].offset })
      i++
      j++
      continue
    }
    const skip = resync(shown, said, i, j)
    if (!skip) break
    i += skip.di
    j += skip.dj
  }
  return points
}

/** Finds each text block of `root` in `spoken`, reading down the page and the text together. */
export function findAnchors(root: ParentNode, spoken: string): SpeechAnchor[] {
  const said = spokenLetters(spoken)
  const saidKey = joined(said, 0, said.length)
  const anchors: SpeechAnchor[] = []
  let cursor = 0
  for (const element of root.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)) {
    if (element.closest('pre, table')) continue
    const shown = shownLetters(element)
    if (shown.length === 0) continue
    const found = locate(shown, saidKey, cursor)
    if (!found) continue
    // Found a few words in (a respelled word near the start hid the first ones): walk back
    // over those too, but not into what an earlier block already took.
    const back = align(
      shown.slice(0, found.i).reverse(),
      said.slice(cursor, found.j).reverse(),
      0,
      0
    )
    const points = [...back.reverse(), ...align(shown, said, found.i, found.j)]
    if (points.length === 0) continue
    const last = points[points.length - 1]
    // The block ends with its word, and the full stop or comma right after it.
    let end = last.char + 1
    while (end < spoken.length && /\S/.test(spoken[end]) && !LETTER.test(spoken[end])) end++
    anchors.push({ element, start: points[0].char, end, points })
    // The next block is looked for after every spoken letter this one took, skips included.
    const next = said.findIndex((letter) => letter.at > last.char)
    cursor = next === -1 ? said.length : next
  }
  return anchors
}

/** Where each anchor starts and ends on the page, measured from `containerTop`, top to bottom. */
export function measureStops(anchors: SpeechAnchor[], containerTop: number): SpeechStop[] {
  const stops: SpeechStop[] = []
  let lastY = 0
  const push = (y: number, char: number): void => {
    lastY = Math.max(y, lastY)
    stops.push({ y: lastY, char })
  }
  for (const { element, start, end } of anchors) {
    const rect = element.getBoundingClientRect()
    // A list item's own words end where its nested list begins, not where that list ends.
    const nested = element.querySelector('ul, ol, blockquote, pre, table, p')
    const bottom = nested ? nested.getBoundingClientRect().top : rect.bottom
    push(rect.top - containerTop, start)
    push(Math.max(bottom, rect.top) - containerTop, end)
  }
  return stops
}

/**
 * A line's height in page px, like the rects it is compared with. The style is in the element's
 * own CSS px, which the app's zoom (`uiFontScale`) stretches on screen.
 */
function lineHeightOf(element: HTMLElement, rect: DOMRect): number {
  const style = getComputedStyle(element)
  const height = parseFloat(style.lineHeight)
  const css =
    Number.isFinite(height) && height > 0 ? height : (parseFloat(style.fontSize) || 13) * 1.4
  return css * effectiveZoom(element, rect)
}

/** Where on screen spoken letter `char` is: the last matched letter at or before it. */
function pointAt(points: SpeechPoint[], char: number): SpeechPoint {
  let low = 0
  let high = points.length - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (points[middle].char <= char) low = middle
    else high = middle - 1
  }
  return points[low]
}

/** The text node and offset where letter `n` of an element's own words (spaces collapsed) sits. */
function domPosition(element: HTMLElement, n: number): { node: Text; offset: number } | null {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let count = 0
  let spaced = true
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest(NESTED_SELECTOR) !== element) continue
    const data = (node as Text).data
    for (let offset = 0; offset < data.length; offset++) {
      if (/\s/.test(data[offset])) {
        if (spaced) continue
        spaced = true
      } else {
        spaced = false
      }
      if (count === n) return { node: node as Text, offset }
      count++
    }
  }
  return null
}

/** How many lines down its block the letter sits, as the browser wrapped it; null if it cannot tell. */
function wrappedLine(anchor: SpeechAnchor, char: number, top: number, lineHeight: number) {
  const within = Math.max(0, Math.min(char - anchor.start, anchor.end - anchor.start - 1))
  const position = anchor.points?.length
    ? pointAt(anchor.points, char)
    : domPosition(anchor.element, within)
  if (!position) return null
  const range = document.createRange()
  range.setStart(position.node, position.offset)
  range.setEnd(position.node, position.offset + 1)
  const rect = range.getClientRects?.()[0]
  if (!rect || rect.height === 0) return null
  const middle = rect.top + rect.height / 2
  return Math.max(0, Math.round((middle - top - lineHeight / 2) / lineHeight))
}

/**
 * The middle of the line of the message the voice is on when it says letter `char`, in pixels
 * down from `containerTop`. The line is the one the browser actually wrapped the letter onto. It
 * holds still along a line and jumps a line's height when the voice reaches the next one; moving
 * to a new paragraph jumps by the gap too. Null when no text matches.
 */
export function lineYAtChar(
  anchors: SpeechAnchor[],
  containerTop: number,
  char: number
): number | null {
  if (anchors.length === 0) return null
  // The last block the voice has reached; before the first one, that one.
  const anchor = anchors.filter((a) => a.start <= char).pop() ?? anchors[0]
  const rect = anchor.element.getBoundingClientRect()
  const nested = anchor.element.querySelector('ul, ol, blockquote, pre, table, p')
  const bottom = nested ? nested.getBoundingClientRect().top : rect.bottom
  const lineHeight = lineHeightOf(anchor.element, rect)
  const lines = Math.max(1, Math.round((bottom - rect.top) / lineHeight))
  let line = wrappedLine(anchor, char, rect.top, lineHeight)
  if (line === null) {
    // Cannot see the wrapping: guess from how far through the block's letters it is.
    const span = anchor.end - anchor.start
    const through = span > 0 ? Math.min(Math.max((char - anchor.start) / span, 0), 0.9999) : 0
    line = Math.floor(through * lines)
  }
  return rect.top - containerTop + Math.min(line, lines - 1) * lineHeight + lineHeight / 2
}

function interpolate(stops: SpeechStop[], key: keyof SpeechStop, value: number): number {
  const other = key === 'y' ? 'char' : 'y'
  if (value <= stops[0][key]) return stops[0][other]
  for (let i = 1; i < stops.length; i++) {
    const from = stops[i - 1]
    const to = stops[i]
    if (value <= to[key]) {
      const span = to[key] - from[key]
      return span <= 0
        ? to[other]
        : from[other] + ((to[other] - from[other]) * (value - from[key])) / span
    }
  }
  return stops[stops.length - 1][other]
}

/** How far down the message (in pixels) the voice is when it says letter `char`. */
export function yAtChar(stops: SpeechStop[], char: number): number {
  return interpolate(stops, 'char', char)
}

/** Which letter the voice is at when it has reached `y` pixels down the message. */
export function charAtY(stops: SpeechStop[], y: number): number {
  return interpolate(stops, 'y', y)
}

/** Where the sentence holding letter `char` begins, never earlier than the block it is in. */
export function sentenceStart(spoken: string, char: number, blockStart = 0): number {
  let start = blockStart
  const boundary = /[.!?]+["')\]]*\s+/g
  for (let match = boundary.exec(spoken); match; match = boundary.exec(spoken)) {
    const after = match.index + match[0].length
    if (after > char) break
    if (after > start) start = after
  }
  return start
}

function caretRangeAt(x: number, y: number): Range | null {
  if (document.caretPositionFromPoint) {
    const position = document.caretPositionFromPoint(x, y)
    if (!position) return null
    const range = document.createRange()
    range.setStart(position.offsetNode, position.offset)
    return range
  }
  return document.caretRangeFromPoint?.(x, y) ?? null
}

/** The start of the sentence under the point (x, y) on screen, as a letter of `spoken`; null off any words. */
export function spokenCharAtPoint(
  anchors: SpeechAnchor[],
  spoken: string,
  x: number,
  y: number
): number | null {
  const caret = caretRangeAt(x, y)
  if (!caret) return null
  // The deepest block holding the point comes last, since a nested item follows its parent.
  const anchor = anchors.filter((a) => a.element.contains(caret.startContainer)).pop()
  if (!anchor) return null
  if (anchor.points?.length) {
    // The last matched letter that is not past the click.
    const reached = anchor.points.filter((p) => caret.comparePoint(p.node, p.offset) < 0).pop()
    return sentenceStart(spoken, reached?.char ?? anchor.start, anchor.start)
  }
  const before = document.createRange()
  before.setStart(anchor.element, 0)
  before.setEnd(caret.startContainer, caret.startOffset)
  const typed = before.toString().replace(/\s+/g, ' ').trimStart().length
  const char = anchor.start + Math.min(typed, anchor.end - anchor.start)
  return sentenceStart(spoken, char, anchor.start)
}
