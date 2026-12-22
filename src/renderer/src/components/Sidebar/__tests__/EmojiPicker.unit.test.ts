import { describe, expect, it } from 'vitest'
import { leadingEmoji, withLeadingEmoji } from '../EmojiPicker'

describe('leadingEmoji', () => {
  it('reads the emoji a title starts with, joiners and all', () => {
    expect(leadingEmoji('🐛 Fix the sidebar')).toBe('🐛')
    expect(leadingEmoji('👨‍💻 Pair session')).toBe('👨‍💻')
    expect(leadingEmoji('🛠️ Tooling')).toBe('🛠️')
  })

  it('is blank when the title starts with text', () => {
    expect(leadingEmoji('Fix the sidebar')).toBe('')
    expect(leadingEmoji('')).toBe('')
  })
})

describe('withLeadingEmoji', () => {
  it('swaps the leading emoji for another', () => {
    expect(withLeadingEmoji('🐛 Fix the sidebar', '🚀')).toBe('🚀 Fix the sidebar')
    expect(withLeadingEmoji('👨‍💻 Pair session', '🎮')).toBe('🎮 Pair session')
  })

  it('adds one to a title without an emoji', () => {
    expect(withLeadingEmoji('Fix the sidebar', '🚀')).toBe('🚀 Fix the sidebar')
  })

  it('keeps only the first character of what was typed', () => {
    expect(withLeadingEmoji('Fix it', ' 🎨🎵 ')).toBe('🎨 Fix it')
  })

  it('removes the emoji when given blank', () => {
    expect(withLeadingEmoji('🐛 Fix the sidebar', '')).toBe('Fix the sidebar')
    expect(withLeadingEmoji('🐛', '')).toBe('')
  })
})
