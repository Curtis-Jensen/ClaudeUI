import { describe, expect, it } from 'vitest'
import { localImagePath } from '../MarkdownImage'

describe('localImagePath', () => {
  it('accepts absolute POSIX and Windows image paths', () => {
    expect(localImagePath('/Users/me/shot.png')).toBe('/Users/me/shot.png')
    expect(localImagePath('C:\\shots\\a.jpg')).toBe('C:\\shots\\a.jpg')
  })

  it('decodes file:// URLs', () => {
    expect(localImagePath('file:///Users/me/my%20shot.png')).toBe('/Users/me/my shot.png')
    expect(localImagePath('file:///C:/shots/a.png')).toBe('C:/shots/a.png')
  })

  it('rejects remote, relative and non-image sources', () => {
    expect(localImagePath('https://example.com/a.png')).toBeNull()
    expect(localImagePath('shots/a.png')).toBeNull()
    expect(localImagePath('/Users/me/page.html')).toBeNull()
  })
})
