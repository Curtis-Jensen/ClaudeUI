import { describe, expect, it } from 'vitest'
import { parseLink } from '../link-inbox'

describe('parseLink', () => {
  it('reads the prompt and folder of a new-thread link', () => {
    const link = 'claudeui://new?prompt=Run%20the%20data%20tests&cwd=~%2FRepositories%2Fsearch'
    expect(parseLink(link)).toEqual({ prompt: 'Run the data tests', cwd: '~/Repositories/search' })
  })

  it('leaves the folder out when the link has none', () => {
    expect(parseLink('claudeui:new?prompt=hi\n')).toEqual({ prompt: 'hi', cwd: null })
  })

  it('ignores other schemes, other actions and empty prompts', () => {
    expect(parseLink('https://new?prompt=hi')).toBeNull()
    expect(parseLink('claudeui://send?prompt=hi')).toBeNull()
    expect(parseLink('claudeui://new?prompt=%20')).toBeNull()
    expect(parseLink('not a link')).toBeNull()
  })
})
