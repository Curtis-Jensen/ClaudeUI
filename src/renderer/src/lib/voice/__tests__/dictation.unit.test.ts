/**
 * Layer 1 tests for dictation placement — the transcript lands at the caret the
 * recording started with, and words typed while talking stay in the order they
 * were typed relative to the words spoken. Pure functions over strings; the
 * rekey map is stubbed for the store.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'

const rekeys = vi.hoisted(() => new Map<string, string>())
vi.mock('../../../stores/replica', () => ({
  resolveRekeyed: (id: string) => rekeys.get(id) ?? id
}))

import {
  applyEdit,
  beginDictation,
  commitDictation,
  dictationFor,
  layoutOf,
  locate,
  place,
  resetDictationForTests,
  setDictation,
  takeDictation,
  useDictationStore,
  type Dictation
} from '../dictation'

interface Box {
  text: string
  dictation: Dictation
}

/** The speaker types `ins` over `value[p, r)` of what the box shows. */
function edit(box: Box, spoken: string, p: number, r: number, ins: string): Box {
  const layout = layoutOf(box.text, box.dictation, spoken)
  const next = applyEdit(box.text, box.dictation, layout, p, r, ins)
  return { text: next.text, dictation: next.dictation }
}

const shown = (box: Box, spoken: string): string => layoutOf(box.text, box.dictation, spoken).value

describe('commitDictation — the transcript lands at the anchor', () => {
  it('appends at the end when the caret was at the end', () => {
    expect(commitDictation('hello', { anchor: 5, splices: [] }, 'world')).toEqual({
      text: 'hello world',
      caret: 11
    })
  })

  it('inserts in the middle, spaced from both neighbours, caret right after what was said', () => {
    const done = commitDictation('fix the bug', { anchor: 7, splices: [] }, 'login')
    expect(done.text).toBe('fix the login bug')
    expect(done.caret).toBe('fix the login'.length)
  })

  it('goes at the very start', () => {
    expect(commitDictation('world', { anchor: 0, splices: [] }, 'hello').text).toBe('hello world')
  })

  it('does not double a space the draft already has', () => {
    expect(commitDictation('a ', { anchor: 2, splices: [] }, 'b').text).toBe('a b')
    expect(commitDictation('a b', { anchor: 1, splices: [] }, 'x ').text).toBe('a x b')
  })

  it('leaves the draft alone when nothing was said', () => {
    expect(commitDictation('keep', { anchor: 2, splices: [] }, '')).toEqual({
      text: 'keep',
      caret: 2
    })
  })

  it('clamps an anchor that outlived the text it pointed into', () => {
    expect(commitDictation('ab', { anchor: 99, splices: [] }, 'c').text).toBe('ab c')
  })
})

describe('typing while talking', () => {
  it('a word typed at the live edge stays after what was said so far', () => {
    let box: Box = { text: '', dictation: { anchor: 0, splices: [] } }
    // "send it to" is on screen, the caret at its end; the speaker types " Xiaoyu".
    box = edit(box, 'send it to', 10, 10, ' Xiaoyu')
    expect(box.dictation.splices).toEqual([{ afterWords: 3, text: ' Xiaoyu' }])
    expect(shown(box, 'send it to')).toBe('send it to Xiaoyu')
  })

  it('words said after the typed word land after it, not before it', () => {
    const box: Box = {
      text: '',
      dictation: { anchor: 0, splices: [{ afterWords: 3, text: ' Xiaoyu' }] }
    }
    expect(shown(box, 'send it to by Friday')).toBe('send it to Xiaoyu by Friday')
    expect(commitDictation(box.text, box.dictation, 'send it to by Friday').text).toBe(
      'send it to Xiaoyu by Friday'
    )
  })

  it('survives the final pass rewording the words around it', () => {
    const box: Box = {
      text: '',
      dictation: { anchor: 0, splices: [{ afterWords: 3, text: 'Xiaoyu' }] }
    }
    expect(shown(box, 'Send it to, by Friday.')).toBe('Send it to, Xiaoyu by Friday.')
  })

  it('adds a space where a typed word would fuse with the speech around it', () => {
    const box: Box = { text: '', dictation: { anchor: 0, splices: [{ afterWords: 2, text: 'X' }] } }
    expect(shown(box, 'hi there you')).toBe('hi there X you')
    expect(shown(box, 'hi there')).toBe('hi there X')
  })

  it('keeps typing into the same run', () => {
    let box: Box = { text: '', dictation: { anchor: 0, splices: [] } }
    box = edit(box, 'hi there', 8, 8, 'Xia')
    // The composed value is now "hi there Xia"; the speaker adds "oyu" at its end.
    box = edit(box, 'hi there', 12, 12, 'oyu')
    expect(box.dictation.splices).toEqual([{ afterWords: 2, text: 'Xiaoyu' }])
  })

  it('backspace removes typed text but never spoken words', () => {
    let box: Box = { text: '', dictation: { anchor: 0, splices: [{ afterWords: 2, text: ' Xi' }] } }
    // "hi there Xi" — delete the "i".
    box = edit(box, 'hi there', 10, 11, '')
    expect(box.dictation.splices).toEqual([{ afterWords: 2, text: ' X' }])
    // Delete "there" (spoken): nothing changes.
    const before = shown(box, 'hi there')
    box = edit(box, 'hi there', 3, 8, '')
    expect(shown(box, 'hi there')).toBe(before)
  })

  it('a run emptied by deleting is dropped', () => {
    let box: Box = { text: '', dictation: { anchor: 0, splices: [{ afterWords: 2, text: 'X' }] } }
    // "hi there X": delete the "X".
    box = edit(box, 'hi there', 9, 10, '')
    expect(box.dictation.splices).toEqual([])
  })

  it('a caret inside a spoken word pins the run after that word', () => {
    let box: Box = { text: '', dictation: { anchor: 0, splices: [] } }
    box = edit(box, 'send it to Bob', 6, 6, 'Z') // between "i" and "t" of "it"
    expect(box.dictation.splices).toEqual([{ afterWords: 2, text: 'Z' }])
  })

  it('a caret before a spoken word pins the run before it', () => {
    let box: Box = { text: '', dictation: { anchor: 0, splices: [] } }
    box = edit(box, 'send it', 5, 5, 'Z') // right before "it"
    expect(box.dictation.splices).toEqual([{ afterWords: 1, text: 'Z' }])
    expect(shown(box, 'send it')).toBe('send Z it')
  })

  it('keeps runs sorted when typing earlier in the sentence after a later one', () => {
    let box: Box = { text: '', dictation: { anchor: 0, splices: [{ afterWords: 4, text: ' B' }] } }
    box = edit(box, 'a b c d', 1, 1, 'A')
    expect(box.dictation.splices.map((s) => s.afterWords)).toEqual([1, 4])
  })
})

describe('typing around the dictated block', () => {
  it('typing before the block moves the anchor with it', () => {
    let box: Box = { text: 'fix the bug', dictation: { anchor: 7, splices: [] } }
    // Display: "fix the login bug"; type "now " at the start.
    box = edit(box, 'login', 0, 0, 'now ')
    expect(box.text).toBe('now fix the bug')
    expect(box.dictation.anchor).toBe(11)
    expect(shown(box, 'login')).toBe('now fix the login bug')
  })

  it('typing after the block extends the text after the anchor', () => {
    let box: Box = { text: 'fix the bug', dictation: { anchor: 7, splices: [] } }
    // Display: "fix the login bug" (17 chars); append " now".
    box = edit(box, 'login', 17, 17, ' now')
    expect(box.text).toBe('fix the bug now')
    expect(box.dictation.anchor).toBe(7)
    expect(shown(box, 'login')).toBe('fix the login bug now')
  })

  it('typing at the start of an empty block extends the text before it', () => {
    let box: Box = { text: 'ab', dictation: { anchor: 1, splices: [] } }
    box = edit(box, '', 1, 1, 'X')
    expect(box.text).toBe('aXb')
    expect(box.dictation.anchor).toBe(2)
  })

  it('a replaced selection that spans the block drops the typed runs it covered', () => {
    let box: Box = {
      text: 'ab',
      dictation: { anchor: 1, splices: [{ afterWords: 1, text: 'T' }] }
    }
    const value = shown(box, 'hello') // "a hello T b"? — compose first
    box = edit(box, 'hello', 0, value.length, 'new')
    expect(box.text).toBe('new')
    expect(box.dictation.splices).toEqual([])
  })
})

describe('caret across a re-composition', () => {
  it('a caret in a typed run stays in it as speech grows after it', () => {
    const dictation: Dictation = { anchor: 0, splices: [{ afterWords: 3, text: ' Xia' }] }
    const caret = locate(layoutOf('', dictation, 'send it to'), 'send it to Xia'.length)
    expect(caret).toEqual({ kind: 'splice', index: 0, offset: 4 })
    const grown = layoutOf('', dictation, 'send it to by Friday')
    expect(place(grown, caret)).toBe('send it to Xia'.length)
  })

  it('a caret in the text after the block follows it as the block grows', () => {
    const dictation: Dictation = { anchor: 3, splices: [] }
    const caret = locate(layoutOf('abcdef', dictation, 'x'), 'abc x def'.length - 1)
    expect(caret).toEqual({ kind: 'after', index: 5 })
    expect(place(layoutOf('abcdef', dictation, 'x yz'), caret)).toBe('abc x yz def'.length - 1)
  })

  it('a caret in the text before the block does not move', () => {
    const layout = layoutOf('abcdef', { anchor: 3, splices: [] }, 'x')
    expect(place(layout, locate(layout, 1))).toBe(1)
  })
})

describe('dictation store', () => {
  beforeEach(() => {
    rekeys.clear()
    resetDictationForTests()
  })

  it('keeps one dictation per session and hands it over once', () => {
    beginDictation('s1', 4)
    setDictation('s1', { anchor: 4, splices: [{ afterWords: 1, text: 'x' }] })
    expect(takeDictation('s1')).toEqual({ anchor: 4, splices: [{ afterWords: 1, text: 'x' }] })
    expect(takeDictation('s1')).toBeNull()
  })

  it('follows a rekey made mid-recording', () => {
    beginDictation('new-1', 2)
    rekeys.set('new-1', 'real-1')
    expect(dictationFor(useDictationStore.getState().active, 'real-1')).toEqual({
      anchor: 2,
      splices: []
    })
    setDictation('real-1', { anchor: 2, splices: [{ afterWords: 0, text: 'y' }] })
    expect(Object.keys(useDictationStore.getState().active)).toEqual(['new-1'])
    expect(takeDictation('real-1')?.splices).toHaveLength(1)
  })
})
