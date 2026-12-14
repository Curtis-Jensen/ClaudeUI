/**
 * @vitest-environment node
 *
 * The Claude side of the stalled-session detector: `stallProbe()` reports the
 * running turn's liveness facts, and `restartStalled()` tears the session down,
 * SIGKILLs its cli.js by PID (only while the process has not exited), waits for
 * the old run loop, and respawns resuming the same session without a prompt.
 *
 * Mock scaffold mirrors `claude-session-resume-missing.test.ts`; os.homedir is
 * pointed at a temp dir so nothing touches the real ~/.claude.
 */
import { describe, it, expect, vi, afterEach, afterAll } from 'vitest'
import * as fs from 'fs'
import { subscribeWindowToSync } from '../../../test/helpers/sync-subscriber-window'
import { clearSyncSubscribersForTests } from '../sync-host'

const { TEMP_HOME } = await vi.hoisted(async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  return { TEMP_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'claude-stall-')) }
})

vi.mock('os', async () => {
  const actual = await vi.importActual<typeof import('os')>('os')
  return {
    ...actual,
    homedir: () => TEMP_HOME,
    default: { ...actual, homedir: () => TEMP_HOME }
  }
})

const { mockQuery } = vi.hoisted(() => ({ mockQuery: vi.fn() }))

vi.mock('electron', async () => await import('../../../test/stubs/electron-shim'))
vi.mock('../../sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../sdk')>()
  return {
    ...actual,
    query: mockQuery,
    locateBunClaude: (): string => __filename,
    getCliVersion: (): string => '0.0.0-test'
  }
})
vi.mock('../../opencode/OpencodeServerManager', () => ({
  opencodeServerManager: {
    setServerStartedHook: () => {},
    isBinaryAvailable: (): boolean => false
  }
}))
vi.mock('../cross-engine-dispatcher', () => ({
  crossEngineDispatcher: { dispatch: vi.fn(), resolveApproval: vi.fn(), disposeFor: vi.fn() },
  crossEngineDispatchAvailable: (): boolean => false
}))
vi.mock('../logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../ui-config', () => ({
  saveSlashCommands: vi.fn(),
  loadEngineConfig: vi.fn(() => ({}))
}))
vi.mock('../claude-mcp', () => ({
  loadMcpServers: vi.fn(() => ({})),
  readDisabledMcpServers: vi.fn(() => [])
}))
vi.mock('../session-history', () => ({
  computeTokenMetrics: vi.fn(async () => ({ totalTokens: 0, totalCostUsd: 0 })),
  fallbackBlockText: vi.fn(() => '')
}))
vi.mock('../skill-scanner', () => ({ scanSkills: vi.fn(async () => []) }))
vi.mock('../subagent-watcher', () => ({ unwatchAllSubagents: vi.fn() }))
vi.mock('../context-window', () => ({ getContextWindowSize: vi.fn(() => 200000) }))
vi.mock('../usage-fetcher', () => ({
  usageFetcher: { updateFromRateLimitEvent: vi.fn(), fetch: vi.fn(async () => null) }
}))
vi.mock('../usage-provider', () => ({ resolveUsageProvider: vi.fn() }))
vi.mock('../../../main/services/account-manager', () => ({
  accountManager: { getState: vi.fn(() => ({ enabled: false, activeId: null })) }
}))
vi.mock('../../../main/auth/ClaudeAuthProvider', () => ({
  claudeAuthProvider: { buildAccountRef: vi.fn(() => null), updateAuthSource: vi.fn() }
}))

// Import AFTER mocks.
import { ClaudeSession } from '../claude-session'
import type { BrowserWindow } from 'electron'

const live: ClaudeSession[] = []

afterEach(() => {
  for (const s of live.splice(0)) s.cancel()
  clearSyncSubscribersForTests()
  vi.clearAllMocks()
})

afterAll(() => {
  fs.rmSync(TEMP_HOME, { recursive: true, force: true })
})

interface FakeHandle {
  pid: number | undefined
  exited: boolean
  options: Record<string, unknown>
}

/**
 * A query handle that yields `system/init` and then hangs (a stalled turn) until
 * the run's abort signal fires, which is how cancel() ends a real one.
 */
function installFakeQuery(pids: Array<number | undefined>): FakeHandle[] {
  const handles: FakeHandle[] = []
  mockQuery.mockImplementation(({ options }: { options: Record<string, unknown> }) => {
    const signal = (options.abortController as AbortController).signal
    const h: FakeHandle = { pid: pids[handles.length], exited: false, options }
    handles.push(h)
    return {
      pid: h.pid,
      hasExited: () => h.exited,
      async *[Symbol.asyncIterator](): AsyncGenerator<unknown> {
        yield { type: 'system', subtype: 'init', session_id: 'sid-1', model: 'claude-sonnet-4-6' }
        await new Promise<void>((resolve) => {
          if (signal.aborted) resolve()
          else signal.addEventListener('abort', () => resolve(), { once: true })
        })
        h.exited = true
      },
      initializationResult: (): Promise<never> => new Promise<never>(() => {}),
      interrupt: vi.fn(async () => {})
    }
  })
  return handles
}

function makeWin(): BrowserWindow {
  const win = {
    isDestroyed: () => false,
    webContents: { send: (): void => {} }
  } as unknown as BrowserWindow
  subscribeWindowToSync(
    win as unknown as { webContents: { send: (c: string, ...a: unknown[]) => void } }
  )
  return win
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5))
  expect(check()).toBe(true)
}

function startStalled(pids: Array<number | undefined>): {
  session: ClaudeSession
  handles: FakeHandle[]
} {
  const handles = installFakeQuery(pids)
  const session = new ClaudeSession('rid', makeWin(), '/r/repo')
  live.push(session)
  void session.run('go')
  return { session, handles }
}

describe('ClaudeSession.stallProbe', () => {
  it('is null while no turn runs', () => {
    const session = new ClaudeSession('rid', makeWin(), '/r/repo')
    live.push(session)
    expect(session.stallProbe()).toBeNull()
  })

  it('reports the running turn: start, pid, open tool calls from the inbound frames', async () => {
    const before = Date.now()
    const { session, handles } = startStalled([777])
    await until(() => handles.length === 1 && session.stallProbe()?.pid === 777)
    const onInboundFrame = handles[0].options.onInboundFrame as (f: unknown) => void
    onInboundFrame({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id: 'tu-1', name: 'Bash' }] }
    })
    const probe = session.stallProbe()!
    expect(probe).toMatchObject({
      running: true,
      pid: 777,
      processExited: false,
      openToolCount: 1,
      approvalParked: false,
      liveTaskCount: 0
    })
    expect(probe.turnStartedAt).toBeGreaterThanOrEqual(before)
    expect(probe.lastActivityAt).toBeGreaterThanOrEqual(probe.turnStartedAt!)
    onInboundFrame({
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: 'tu-1', content: 'ok' }] }
    })
    expect(session.stallProbe()!.openToolCount).toBe(0)
  })
})

describe('ClaudeSession.restartStalled', () => {
  it('cancels, SIGKILLs the pid, waits for the old loop, then respawns resuming the session', async () => {
    const { session, handles } = startStalled([777, 888])
    const kill = vi.fn()
    session.killProcess = kill
    await until(() => session.stallProbe()?.pid === 777)

    await session.restartStalled()

    expect(kill).toHaveBeenCalledWith(777, 'SIGKILL')
    // The old run loop finished before the respawn started.
    expect(handles[0].exited).toBe(true)
    await until(() => handles.length === 2)
    expect(handles[1].options.resume).toBe('sid-1')
    // Spawn-only: no prompt, so no turn is running.
    expect(session.stallProbe()).toBeNull()
  })

  it('does not signal a process that already exited (its pid may be recycled)', async () => {
    const { session, handles } = startStalled([777, 888])
    const kill = vi.fn()
    session.killProcess = kill
    await until(() => session.stallProbe()?.pid === 777)
    handles[0].exited = true

    await session.restartStalled()

    expect(kill).not.toHaveBeenCalled()
    await until(() => handles.length === 2)
  })

  it('with no pid known still cancels and respawns', async () => {
    const { session, handles } = startStalled([undefined, 888])
    const kill = vi.fn()
    session.killProcess = kill
    await until(() => handles.length === 1 && session.stallProbe() !== null)

    await session.restartStalled()

    expect(kill).not.toHaveBeenCalled()
    await until(() => handles.length === 2)
  })

  it('ignores ESRCH from the kill (it died in between)', async () => {
    const { session, handles } = startStalled([777, 888])
    session.killProcess = () => {
      throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' })
    }
    await until(() => session.stallProbe()?.pid === 777)

    await expect(session.restartStalled()).resolves.toBeUndefined()
    await until(() => handles.length === 2)
  })
})
