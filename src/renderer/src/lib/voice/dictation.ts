/**
 * Dictation placement — where spoken words land in the draft, and how typing
 * during a recording mixes with them.
 *
 * A recording is anchored at the caret the speaker had when it started. While
 * it runs, the box shows the draft with the live transcript inserted at that
 * anchor; when it ends, the transcript becomes ordinary draft text there.
 *
 * Typing while talking (the tricky word): the draft text stays the speaker's
 * own, and each typed run is remembered as a SPLICE — "after the Nth spoken
 * word". The transcript is revised as the engine hears more (and replaced by
 * the final pass at the end), so a splice is pinned to a word COUNT, not to a
 * character offset: "send it to <Xiaoyu> by Friday" stays in that order
 * whatever the engine finally writes for the words around it.
 *
 * The box is a controlled textarea whose value is that composition, so every
 * edit the speaker makes has to be mapped back: `layoutOf` builds the
 * composition with the position of every piece, `applyEdit` turns "this range
 * of the box became that string" into new draft text + splices, and `locate` /
 * `place` carry the caret across a re-composition. Pure functions; the store at
 * the bottom only keeps one {@link Dictation} per session.
 *
 * Client-local like the voice notices: not replicated, not persisted.
 */

import { create } from 'zustand'
import { resolveRekeyed } from '../../stores/replica'

/** A typed run, pinned after the Nth spoken word (0 = before the first). */
export interface Splice {
  afterWords: number
  text: string
}

export interface Dictation {
  /** Index into the draft text where the transcript goes. */
  anchor: number
  /** Sorted by `afterWords`, at most one per count. */
  splices: Splice[]
}

/** A caret position that survives a re-composition of the box. */
export type Caret =
  | { kind: 'before'; index: number }
  | { kind: 'after'; index: number }
  | { kind: 'splice'; index: number; offset: number }
  | { kind: 'spoken'; at: number }

type PartKind = 'before' | 'gap' | 'spoken' | 'typed' | 'after'

interface Part {
  kind: PartKind
  text: string
  /** Offset of this part in the composed value. */
  start: number
  /** `spoken`: offset of this piece in the transcript. */
  spokenFrom?: number
  /** `typed`: index into the dictation's splices. */
  splice?: number
}

export interface Layout {
  parts: Part[]
  /** What the box shows. */
  value: string
  /** The anchor, clamped to the draft. */
  anchor: number
  beforeEnd: number
  blockStart: number
  /** End of the dictated block (spoken + typed runs) — the live edge. */
  blockEnd: number
  afterStart: number
  hasBlock: boolean
  /** The transcript the layout was built from (trimmed). */
  spoken: string
}

interface Word {
  start: number
  end: number
}

function wordsOf(spoken: string): Word[] {
  const words: Word[] = []
  const word = /\S+/g
  for (let m = word.exec(spoken); m; m = word.exec(spoken)) {
    words.push({ start: m.index, end: m.index + m[0].length })
  }
  return words
}

/**
 * Where a splice pinned after `afterWords` words sits in the transcript: right
 * behind the last of them, so the whitespace that follows stays with the words
 * still to come ("to" + typed + " by Friday").
 */
function splitPoint(spoken: string, words: Word[], afterWords: number): number {
  if (afterWords <= 0) return 0
  if (afterWords >= words.length) return spoken.length
  return words[afterWords - 1].end
}

/** Compose the draft, the live transcript and the typed runs into what the box shows. */
export function layoutOf(text: string, dictation: Dictation, transcript: string): Layout {
  const spoken = transcript.trim()
  const anchor = Math.min(Math.max(dictation.anchor, 0), text.length)
  const words = wordsOf(spoken)

  interface Piece {
    kind: PartKind
    text: string
    spokenFrom?: number
    splice?: number
  }
  const block: Piece[] = []
  let pos = 0
  dictation.splices.forEach((splice, index) => {
    const at = Math.max(pos, splitPoint(spoken, words, splice.afterWords))
    if (at > pos) block.push({ kind: 'spoken', text: spoken.slice(pos, at), spokenFrom: pos })
    if (splice.text) block.push({ kind: 'typed', text: splice.text, splice: index })
    pos = at
  })
  if (pos < spoken.length) block.push({ kind: 'spoken', text: spoken.slice(pos), spokenFrom: pos })

  const pieces: Piece[] = []
  if (anchor > 0) pieces.push({ kind: 'before', text: text.slice(0, anchor) })
  pieces.push(...block)
  if (anchor < text.length) pieces.push({ kind: 'after', text: text.slice(anchor) })

  const parts: Part[] = []
  let value = ''
  let previous: Piece | null = null
  for (const piece of pieces) {
    // Pieces that would fuse into one word get a space the speaker did not type;
    // it is part of the composition, never of the draft.
    if (block.length > 0 && previous && !/\s$/.test(previous.text) && !/^\s/.test(piece.text)) {
      parts.push({ kind: 'gap', text: ' ', start: value.length })
      value += ' '
    }
    parts.push({ ...piece, start: value.length })
    value += piece.text
    previous = piece
  }

  const beforeEnd = anchor
  const blockParts = parts.filter((part) => part.kind === 'spoken' || part.kind === 'typed')
  const first = blockParts[0]
  const last = blockParts[blockParts.length - 1]
  const afterPart = parts.find((part) => part.kind === 'after')
  return {
    parts,
    value,
    anchor,
    beforeEnd,
    blockStart: first ? first.start : beforeEnd,
    blockEnd: last ? last.start + last.text.length : beforeEnd,
    afterStart: afterPart ? afterPart.start : value.length,
    hasBlock: blockParts.length > 0,
    spoken
  }
}

export interface EditResult {
  text: string
  dictation: Dictation
  caret: Caret
}

/**
 * The speaker changed `layout.value[p, r)` into `ins` (a keystroke, a paste, a
 * deletion). Return the draft and splices that compose to it — except that the
 * spoken words are not the speaker's to edit, so changes to them are undone.
 */
export function applyEdit(
  text: string,
  dictation: Dictation,
  layout: Layout,
  p: number,
  r: number,
  ins: string
): EditResult {
  const { anchor } = layout

  // Before the block: ordinary draft text, and the anchor moves with it.
  if (r <= layout.beforeEnd) {
    return {
      text: text.slice(0, p) + ins + text.slice(r),
      dictation: { anchor: anchor + ins.length - (r - p), splices: dictation.splices },
      caret: { kind: 'before', index: p + ins.length }
    }
  }

  // After the block. A keystroke exactly at the block's end is NOT here: it is
  // the speaker typing into what is being said (a splice).
  if (p >= layout.afterStart && (p > layout.blockEnd || !layout.hasBlock)) {
    const tp = anchor + (p - layout.afterStart)
    const tr = anchor + (r - layout.afterStart)
    return {
      text: text.slice(0, tp) + ins + text.slice(tr),
      dictation: { anchor, splices: dictation.splices },
      caret: { kind: 'after', index: tp + ins.length }
    }
  }

  if (p >= layout.beforeEnd && r <= layout.afterStart) {
    return editBlock(text, dictation, layout, p, r, ins)
  }
  return editAcross(text, dictation, layout, p, r, ins)
}

/** An edit entirely inside the dictated block. */
function editBlock(
  text: string,
  dictation: Dictation,
  layout: Layout,
  p: number,
  r: number,
  ins: string
): EditResult {
  const splices = dictation.splices.map((splice) => ({ ...splice }))
  const typedParts = layout.parts.filter((part) => part.kind === 'typed')

  // Deleting only ever removes typed text.
  if (r > p) {
    for (const part of typedParts) {
      const from = Math.max(p, part.start) - part.start
      const to = Math.min(r, part.start + part.text.length) - part.start
      if (to > from) splices[part.splice!].text = part.text.slice(0, from) + part.text.slice(to)
    }
  }

  let touched: number | null = null
  let offset = 0
  const typed = typedParts.find((part) => part.start <= p && p <= part.start + part.text.length)
  if (typed) {
    const splice = splices[typed.splice!]
    const at = Math.min(p - typed.start, splice.text.length)
    if (ins) splice.text = splice.text.slice(0, at) + ins + splice.text.slice(at)
    touched = typed.splice!
    offset = at + ins.length
  } else if (ins) {
    const piece = layout.parts.find(
      (part) => part.kind === 'spoken' && part.start <= p && p <= part.start + part.text.length
    )
    const i = piece ? piece.spokenFrom! + (p - piece.start) : layout.spoken.length
    // Words that started before the caret are behind it; a caret inside a word
    // pins the run after that word.
    const afterWords = wordsOf(layout.spoken).filter((word) => word.start < i).length
    const existing = splices.findIndex((splice) => splice.afterWords === afterWords)
    if (existing >= 0) {
      splices[existing].text += ins
      touched = existing
      offset = splices[existing].text.length
    } else {
      const next = splices.findIndex((splice) => splice.afterWords > afterWords)
      const at = next < 0 ? splices.length : next
      splices.splice(at, 0, { afterWords, text: ins })
      touched = at
      offset = ins.length
    }
  }

  const kept: Splice[] = []
  const remap = new Map<number, number>()
  splices.forEach((splice, index) => {
    if (!splice.text) return
    remap.set(index, kept.length)
    kept.push(splice)
  })

  let caret: Caret
  if (touched !== null && remap.has(touched)) {
    const index = remap.get(touched)!
    caret = { kind: 'splice', index, offset: Math.min(offset, kept[index].text.length) }
  } else {
    const piece = layout.parts.find(
      (part) => part.kind === 'spoken' && part.start <= p && p <= part.start + part.text.length
    )
    caret = piece
      ? { kind: 'spoken', at: piece.spokenFrom! + (p - piece.start) }
      : { kind: 'before', index: layout.anchor }
  }
  return { text, dictation: { anchor: layout.anchor, splices: kept }, caret }
}

/**
 * An edit that starts outside the block and reaches into it (select-all, then
 * type). The typed runs it touches go; the spoken words stay.
 */
function editAcross(
  text: string,
  dictation: Dictation,
  layout: Layout,
  p: number,
  r: number,
  ins: string
): EditResult {
  const { anchor } = layout
  const toText = (abs: number): number =>
    abs <= layout.beforeEnd
      ? abs
      : abs >= layout.afterStart
        ? anchor + (abs - layout.afterStart)
        : anchor
  const tp = toText(p)
  const tr = toText(r)
  const splices = dictation.splices.filter((_, index) => {
    const part = layout.parts.find((x) => x.kind === 'typed' && x.splice === index)
    return !part || part.start + part.text.length <= p || part.start >= r
  })
  const moved =
    anchor < tp ? anchor : anchor > tr ? anchor + ins.length - (tr - tp) : tp + ins.length
  return {
    text: text.slice(0, tp) + ins + text.slice(tr),
    dictation: { anchor: moved, splices },
    caret: { kind: 'before', index: tp + ins.length }
  }
}

const RANK: Record<PartKind, number> = { typed: 0, before: 1, after: 1, spoken: 2, gap: 3 }

/** The caret at `abs` in the composed value, as something that survives a re-composition. */
export function locate(layout: Layout, abs: number): Caret {
  let best: Part | null = null
  for (const part of layout.parts) {
    if (abs < part.start || abs > part.start + part.text.length) continue
    if (!best || RANK[part.kind] < RANK[best.kind]) best = part
  }
  if (!best || best.kind === 'gap') return { kind: 'before', index: layout.anchor }
  switch (best.kind) {
    case 'typed':
      return { kind: 'splice', index: best.splice!, offset: abs - best.start }
    case 'spoken':
      return { kind: 'spoken', at: best.spokenFrom! + (abs - best.start) }
    case 'after':
      return { kind: 'after', index: layout.anchor + (abs - best.start) }
    default:
      return { kind: 'before', index: abs - best.start }
  }
}

/** Where `caret` sits in a (re-)composed value. */
export function place(layout: Layout, caret: Caret): number {
  switch (caret.kind) {
    case 'before':
      return Math.min(caret.index, layout.beforeEnd)
    case 'after':
      return Math.min(
        layout.afterStart + Math.max(0, caret.index - layout.anchor),
        layout.value.length
      )
    case 'splice': {
      const part = layout.parts.find((x) => x.kind === 'typed' && x.splice === caret.index)
      return part ? part.start + Math.min(caret.offset, part.text.length) : layout.blockEnd
    }
    case 'spoken': {
      const part = layout.parts.find(
        (x) =>
          x.kind === 'spoken' &&
          x.spokenFrom! <= caret.at &&
          caret.at <= x.spokenFrom! + x.text.length
      )
      return part ? part.start + (caret.at - part.spokenFrom!) : layout.blockEnd
    }
  }
}

/** The recording is over: the composition becomes the draft. `caret` is the end of what was said. */
export function commitDictation(
  text: string,
  dictation: Dictation,
  transcript: string
): { text: string; caret: number } {
  const layout = layoutOf(text, dictation, transcript)
  return { text: layout.value, caret: layout.blockEnd }
}

// ---------------------------------------------------------------------------
// One dictation per session, in a client-local store
// ---------------------------------------------------------------------------

interface DictationState {
  active: Record<string, Dictation>
  /** Where the caret goes once a commit has landed in the draft; the box consumes it. */
  landed: Record<string, number>
}

export const useDictationStore = create<DictationState>(() => ({ active: {}, landed: {} }))

/** The stored key that names the same session as `routingId` (rekeys followed). */
function keyFor<T>(record: Record<string, T>, routingId: string): string | undefined {
  const live = resolveRekeyed(routingId)
  return Object.keys(record).find((key) => key === live || resolveRekeyed(key) === live)
}

export function dictationFor(
  active: Record<string, Dictation>,
  routingId: string | null | undefined
): Dictation | null {
  if (!routingId) return null
  const key = keyFor(active, routingId)
  return key === undefined ? null : active[key]
}

export function useDictation(routingId: string | null | undefined): Dictation | null {
  return useDictationStore((state) => dictationFor(state.active, routingId))
}

export function useLandedCaret(routingId: string | null | undefined): number | undefined {
  return useDictationStore((state) => {
    if (!routingId) return undefined
    const key = keyFor(state.landed, routingId)
    return key === undefined ? undefined : state.landed[key]
  })
}

/** A recording starts with the caret at `anchor`. */
export function beginDictation(routingId: string, anchor: number): void {
  setDictation(routingId, { anchor, splices: [] })
}

export function setDictation(routingId: string, dictation: Dictation): void {
  useDictationStore.setState((state) => {
    const active = { ...state.active }
    const key = keyFor(active, routingId) ?? resolveRekeyed(routingId)
    active[key] = dictation
    return { active }
  })
}

/** The recording is over: remove and return its dictation. */
export function takeDictation(routingId: string): Dictation | null {
  const state = useDictationStore.getState()
  const key = keyFor(state.active, routingId)
  if (key === undefined) return null
  const dictation = state.active[key]
  const active = { ...state.active }
  delete active[key]
  useDictationStore.setState({ active })
  return dictation
}

export function noteLandedCaret(routingId: string, caret: number): void {
  useDictationStore.setState((state) => ({
    landed: {
      ...state.landed,
      [keyFor(state.landed, routingId) ?? resolveRekeyed(routingId)]: caret
    }
  }))
}

export function clearLandedCaret(routingId: string): void {
  useDictationStore.setState((state) => {
    const key = keyFor(state.landed, routingId)
    if (key === undefined) return state
    const landed = { ...state.landed }
    delete landed[key]
    return { landed }
  })
}

/** Drop everything. Test seam only. */
export function resetDictationForTests(): void {
  useDictationStore.setState({ active: {}, landed: {} })
}
