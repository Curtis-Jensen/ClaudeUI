/**
 * @vitest-environment node
 *
 * The handle's process facts for the stall monitor: `pid` is the child's, and
 * `hasExited()` turns true once the child's exit/close/error fired — the guard
 * that keeps a restart from signalling a recycled PID. Same fake child as
 * query-inbound-frame.test.ts.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { Readable, Writable } from 'node:stream'
import { EventEmitter } from 'node:events'
import { query } from '../query'
import type { QueryHandle, SDKMessage } from '../types'

function fakeChild(pid: number | undefined): EventEmitter & Record<string, unknown> {
  const stdout = new Readable({ read() {} })
  const stdin = new Writable({
    write(_chunk: Buffer | string, _enc, cb): void {
      cb()
    }
  })
  return Object.assign(new EventEmitter(), {
    stdin,
    stdout,
    stderr: new Readable({ read() {} }),
    kill: (): boolean => true,
    pid
  }) as unknown as EventEmitter & Record<string, unknown>
}

describe('query() — pid and hasExited', () => {
  let handles: QueryHandle[] = []
  afterEach(() => {
    for (const h of handles) void h[Symbol.asyncIterator]().return?.(undefined)
    handles = []
  })

  function open(child: EventEmitter & Record<string, unknown>): QueryHandle {
    const q = query({
      prompt: (async function* () {
        /* no initial prompt */
      })() as AsyncIterable<SDKMessage>,
      options: {
        pathToClaudeCodeExecutable: '/fake/cli.js',
        spawnClaudeCodeProcess: () => child as unknown as import('node:child_process').ChildProcess
      }
    })
    handles.push(q)
    return q
  }

  it('exposes the child’s pid', () => {
    expect(open(fakeChild(4243)).pid).toBe(4243)
  })

  it('a child without a pid reports undefined', () => {
    expect(open(fakeChild(undefined)).pid).toBeUndefined()
  })

  it.each(['exit', 'close'] as const)('hasExited turns true on `%s`', (event) => {
    const child = fakeChild(4243)
    const q = open(child)
    expect(q.hasExited()).toBe(false)
    child.emit(event, null, 'SIGKILL')
    expect(q.hasExited()).toBe(true)
  })

  it('hasExited turns true on a spawn error', () => {
    const child = fakeChild(4243)
    const q = open(child)
    void (async () => {
      try {
        for await (const _m of q) void _m
      } catch {
        /* the spawn error ends the stream */
      }
    })()
    child.emit('error', new Error('spawn ENOENT'))
    expect(q.hasExited()).toBe(true)
  })
})
