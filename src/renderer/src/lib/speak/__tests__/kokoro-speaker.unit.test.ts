import { describe, expect, it } from 'vitest'
import { chunkSpeech, prepareSpeech, speechPieces } from '../kokoro-speaker'

describe('prepareSpeech', () => {
  it('drops code blocks, tables, the mood tag and markdown marks', () => {
    const reply = [
      '## Done',
      'It **works** and the `fix` is in.',
      '```ts',
      'const x = 1',
      '```',
      '| a | b |',
      '- first point',
      '[the docs](https://example.com/x) and https://example.com/y',
      '',
      '[[mood:proud]]'
    ].join('\n')
    const spoken = prepareSpeech(reply)
    expect(spoken).toBe('Done It works and the fix is in. first point the docs and a link')
  })

  it('drops an unfinished code block', () => {
    expect(prepareSpeech('Look:\n```\nnever closed')).toBe('Look:')
  })

  it('shortens very long replies, but leaves a closing summary room to be read in full', () => {
    expect(prepareSpeech('word '.repeat(2000)).length).toBeLessThanOrEqual(4001)
    expect(prepareSpeech('word '.repeat(600)).endsWith('…')).toBe(false)
  })
})

describe('chunkSpeech', () => {
  it('keeps short text in one piece', () => {
    expect(chunkSpeech('One. Two.')).toEqual(['One. Two.'])
  })

  it('splits long text on sentence ends, never mid-sentence', () => {
    const sentence = 'This is a sentence of a fair length for the test. '
    const chunks = chunkSpeech(sentence.repeat(12))
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) expect(chunk.endsWith('.')).toBe(true)
    expect(chunks.join(' ').replace(/\s+/g, ' ')).toBe(sentence.repeat(12).trim())
  })

  it('returns nothing for empty text', () => {
    expect(chunkSpeech('')).toEqual([])
  })
})

describe('speechPieces', () => {
  it("says CLUD's opening line without its label, pitched down, and the rest in the narrator's normal voice", () => {
    const pieces = speechPieces('🦴 CLUD SAY: Clud fix bug.\n\nThe test passes now.')
    expect(pieces.map((piece) => piece.text)).toEqual(['Clud fix bug.', 'The test passes now.'])
    expect(pieces[0].voice.pitch).toBeLessThan(1)
    expect(pieces[1].voice.pitch).toBe(1)
  })

  it('reads a reply without a CLUD line all in the narrator voice', () => {
    const pieces = speechPieces('Done. CLUD SAY: not at the start.')
    expect(pieces).toHaveLength(1)
    expect(pieces[0].voice.pitch).toBe(1)
  })

  it("says only CLUD's line when asked for just that", () => {
    const pieces = speechPieces(
      '🦴 CLUD SAY: Clud fix bug.\n\nThe test passes now.',
      undefined,
      true
    )
    expect(pieces.map((piece) => piece.text)).toEqual(['Clud fix bug.'])
  })

  it('says the whole reply when asked for just CLUD but there is no CLUD line', () => {
    const pieces = speechPieces('All done. The test passes now.', undefined, true)
    expect(pieces.map((piece) => piece.text)).toEqual(['All done. The test passes now.'])
  })
})
