/**
 * Readiness watch for a local Vite dev server (by default the JobNimbus CRM app on
 * http://localhost:9038).
 *
 * Vite prints "ready" as soon as it is listening, but it compiles each module the
 * first time a browser asks for it, which for a big app is a multi-minute wait. This
 * watch asks for those modules itself: it fetches the entry, follows every import
 * Vite rewrote to an absolute path (/src/..., /@fs/..., /@id/...), and counts files
 * compiled against files found. When the count settles the server really is ready,
 * and as a side effect Vite's cache is warm, so the browser's first load is fast.
 *
 * The watch runs only while a window keeps asking for its status (the sidebar card
 * polls it); with nobody asking it stops after a minute.
 *
 * Settings (`~/.claude/ui/settings.json`), all optional:
 *   "devServerWatch": { "name": "CRM", "port": 9038, "entry": "/src/crm.tsx", "enabled": true }
 */

import type { HostNotifier } from '../host'
import type { DevServerStatus } from '../../shared/types'
import { loadSettings } from './ui-config'
import { logger } from './logger'

interface WatchConfig {
  name: string
  port: number
  entry: string
  enabled: boolean
}

const DEFAULT_CONFIG: WatchConfig = {
  name: 'CRM',
  port: 9038,
  entry: '/src/crm.tsx',
  enabled: true
}

const CONCURRENCY = 16
const OFF_POLL_MS = 3_000
const READY_POLL_MS = 5_000
/** How long the entry may take to answer: the first request waits on Vite's dependency pre-bundle. */
const ENTRY_TIMEOUT_MS = 5 * 60_000
const MODULE_TIMEOUT_MS = 2 * 60_000
/** A fetch still pending after this long means something is listening, so the card says "starting". */
const STARTING_AFTER_MS = 500
/** Stop polling once no window has asked for the status for this long. */
const UNWATCHED_STOP_MS = 60_000
/** A warm server finishes in seconds; only a wait longer than this is worth a notification. */
const NOTIFY_AFTER_MS = 20_000

const importPattern =
  /(?:import|export)\s*(?:[\w*{}\s,$]*from\s*)?["'](\/[^"']+)["']|import\(\s*["'](\/[^"']+)["']\s*\)/g

let notify: HostNotifier | undefined
let lastAsked = 0
let loopRunning = false
let status: DevServerStatus = emptyStatus(DEFAULT_CONFIG, 'off')

function emptyStatus(config: WatchConfig, phase: DevServerStatus['phase']): DevServerStatus {
  return {
    name: config.name,
    url: `http://localhost:${config.port}`,
    phase,
    done: 0,
    total: 0,
    failed: 0
  }
}

function readConfig(): WatchConfig {
  const raw = loadSettings().devServerWatch
  if (!raw || typeof raw !== 'object') return DEFAULT_CONFIG
  const value = raw as Partial<Record<keyof WatchConfig, unknown>>
  return {
    name: typeof value.name === 'string' && value.name ? value.name : DEFAULT_CONFIG.name,
    port: typeof value.port === 'number' ? value.port : DEFAULT_CONFIG.port,
    entry:
      typeof value.entry === 'string' && value.entry.startsWith('/')
        ? value.entry
        : DEFAULT_CONFIG.entry,
    enabled: value.enabled !== false
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** Desktop native notifications for "ready". Omitted headless. */
export function setDevServerNotifier(notifier: HostNotifier | undefined): void {
  notify = notifier
}

/** The current status; asking also keeps the watch running. */
export function getDevServerStatus(): DevServerStatus {
  lastAsked = Date.now()
  if (!loopRunning) {
    loopRunning = true
    void runLoop().finally(() => {
      loopRunning = false
    })
  }
  return status
}

async function runLoop(): Promise<void> {
  while (Date.now() - lastAsked < UNWATCHED_STOP_MS) {
    try {
      const config = readConfig()
      if (!config.enabled) {
        status = emptyStatus(config, 'disabled')
        await sleep(OFF_POLL_MS)
        continue
      }
      const origin = `http://localhost:${config.port}`
      if (status.phase === 'ready' && status.url === origin) {
        if (!(await answers(`${origin}${config.entry}`, READY_POLL_MS))) {
          status = emptyStatus(config, 'off')
        }
        await sleep(READY_POLL_MS)
        continue
      }
      const waitStarted = Date.now()
      const up = await waitForEntry(config, origin)
      if (!up) {
        status = emptyStatus(config, 'off')
        await sleep(OFF_POLL_MS)
        continue
      }
      await crawl(config, origin, waitStarted)
    } catch (err) {
      logger.warn('dev-server-watch', `watch loop failed: ${String(err)}`)
      await sleep(OFF_POLL_MS)
    }
  }
}

async function answers(url: string, timeoutMs: number): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    await response.body?.cancel()
    return response.ok
  } catch {
    return false
  }
}

/** Fetch the entry; while the answer is slow in coming the server is listening but still starting. */
async function waitForEntry(config: WatchConfig, origin: string): Promise<boolean> {
  const startedAt = Date.now()
  const markStarting = setTimeout(() => {
    status = { ...emptyStatus(config, 'starting'), startedAt }
  }, STARTING_AFTER_MS)
  try {
    return await answers(`${origin}${config.entry}`, ENTRY_TIMEOUT_MS)
  } finally {
    clearTimeout(markStarting)
  }
}

async function crawl(config: WatchConfig, origin: string, waitStarted: number): Promise<void> {
  const startedAt = status.phase === 'starting' ? (status.startedAt ?? waitStarted) : Date.now()
  const seen = new Set([config.entry])
  const queue = [config.entry]
  let done = 0
  let failed = 0
  let active = 0

  const publish = (): void => {
    status = {
      ...emptyStatus(config, 'compiling'),
      done,
      total: seen.size,
      failed,
      startedAt
    }
  }
  publish()

  const compile = async (path: string): Promise<void> => {
    try {
      const response = await fetch(`${origin}${path}`, {
        signal: AbortSignal.timeout(MODULE_TIMEOUT_MS)
      })
      if (!response.ok) {
        failed++
        await response.body?.cancel()
        return
      }
      const type = response.headers.get('content-type') ?? ''
      if (!type.includes('javascript')) {
        await response.body?.cancel()
        return
      }
      const code = await response.text()
      for (const match of code.matchAll(importPattern)) {
        const next = match[1] ?? match[2]
        if (next && !seen.has(next)) {
          seen.add(next)
          queue.push(next)
        }
      }
    } catch {
      failed++
    } finally {
      done++
      publish()
    }
  }

  await new Promise<void>((resolve) => {
    const pump = (): void => {
      while (active < CONCURRENCY && queue.length > 0) {
        active++
        void compile(queue.shift()!).then(() => {
          active--
          if (active === 0 && queue.length === 0) resolve()
          else pump()
        })
      }
    }
    pump()
  })

  // Every module failing means the server went away mid-crawl, not that it is ready.
  if (failed === done) {
    status = emptyStatus(config, 'off')
    return
  }

  const finishedAt = Date.now()
  status = {
    ...emptyStatus(config, 'ready'),
    done,
    total: seen.size,
    failed,
    startedAt,
    finishedAt
  }
  logger.info(
    'dev-server-watch',
    `${config.name} ready: ${seen.size} files in ${Math.round((finishedAt - startedAt) / 1000)}s, ${failed} failed`
  )
  if (finishedAt - startedAt >= NOTIFY_AFTER_MS) {
    notify?.({
      title: `${config.name} dev server is ready`,
      body: `${seen.size} files compiled in ${Math.round((finishedAt - startedAt) / 1000)}s`
    })
  }
}
