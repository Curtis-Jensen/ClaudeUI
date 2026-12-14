import { describe, expect, it, vi } from 'vitest'

vi.mock('../ui-config', () => ({ loadSettings: () => ({}) }))

import { parseStatusLine } from '../dev-server-control'

describe('parseStatusLine', () => {
  it('reads the state and the checkout from crm-dev.sh output', () => {
    expect(parseStatusLine('running /Users/me/Repositories/jnfe-wt/core-10841')).toEqual({
      state: 'running',
      dir: '/Users/me/Repositories/jnfe-wt/core-10841'
    })
    expect(parseStatusLine('starting /a/b')).toEqual({ state: 'starting', dir: '/a/b' })
    expect(parseStatusLine('stopped')).toEqual({ state: 'stopped' })
  })

  it('treats "already" from start as running', () => {
    expect(parseStatusLine('already /a/b')).toEqual({ state: 'running', dir: '/a/b' })
  })

  it('treats anything unexpected as stopped', () => {
    expect(parseStatusLine('')).toEqual({ state: 'stopped' })
    expect(parseStatusLine('usage: crm-dev.sh status|start [dir]|stop')).toEqual({
      state: 'stopped'
    })
  })
})
