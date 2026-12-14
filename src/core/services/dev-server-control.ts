/**
 * Start / stop / restart for the local CRM dev server, through the owner's
 * `~/Tools/crm-dev.sh` script (it starts Vite detached, so the server outlives
 * any session):
 *
 *   crm-dev.sh status       -> "running <dir>", "starting <dir>" or "stopped"
 *   crm-dev.sh start        -> "starting <dir>" or "already <dir>"; non-zero exit when it can't
 *   crm-dev.sh stop         -> "stopped"
 *
 * It runs in a login shell so `pnpm` and `node` are on PATH. Without the script
 * (another machine) the status is null and the card shows no buttons.
 *
 * Settings (`~/.claude/ui/settings.json`), optional:
 *   "devServerWatch": { "script": "~/Tools/crm-dev.sh" }
 */

import { execFile } from 'child_process'
import { existsSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import type { DevServerControlAction, DevServerControlStatus } from '../../shared/types'
import { loadSettings } from './ui-config'
import { logger } from './logger'

const DEFAULT_SCRIPT = join(homedir(), 'Tools', 'crm-dev.sh')
const RUN_TIMEOUT_MS = 30_000
/** How long a restart waits for the old server to go before starting the new one. */
const STOP_WAIT_MS = 15_000
const STOP_POLL_MS = 500

function scriptPath(): string {
  const raw = (loadSettings().devServerWatch as { script?: unknown } | undefined)?.script
  if (typeof raw !== 'string' || !raw) return DEFAULT_SCRIPT
  return raw.startsWith('~/') ? join(homedir(), raw.slice(2)) : raw
}

const quote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`

/** The script's last output line: an interactive login shell may print its own lines first. */
function run(script: string, arg: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      '/bin/zsh',
      ['-lic', `${quote(script)} ${arg}`],
      { timeout: RUN_TIMEOUT_MS },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(stderr.trim() || err.message))
          return
        }
        const lines = stdout.trim().split('\n')
        resolve((lines[lines.length - 1] ?? '').trim())
      }
    )
  })
}

/** "running /a/b/core-10841" -> { state: 'running', dir: '/a/b/core-10841' }. */
export function parseStatusLine(line: string): DevServerControlStatus {
  const space = line.indexOf(' ')
  const word = space < 0 ? line : line.slice(0, space)
  const dir = space < 0 ? undefined : line.slice(space + 1).trim() || undefined
  if (word === 'running' || word === 'already') return { state: 'running', dir }
  if (word === 'starting') return { state: 'starting', dir }
  return { state: 'stopped' }
}

export async function getDevServerControlStatus(): Promise<DevServerControlStatus | null> {
  const script = scriptPath()
  if (!existsSync(script)) return null
  return parseStatusLine(await run(script, 'status'))
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export async function controlDevServer(
  action: DevServerControlAction
): Promise<DevServerControlStatus | null> {
  const script = scriptPath()
  if (!existsSync(script)) return null
  logger.info('dev-server-control', action)
  if (action === 'stop' || action === 'restart') {
    await run(script, 'stop')
    // The script's "is it starting" check would still see a dying server and refuse to start.
    const deadline = Date.now() + STOP_WAIT_MS
    while (parseStatusLine(await run(script, 'status')).state !== 'stopped') {
      if (Date.now() > deadline) throw new Error('The CRM server did not stop')
      await sleep(STOP_POLL_MS)
    }
    if (action === 'stop') return { state: 'stopped' }
  }
  const started = parseStatusLine(await run(script, 'start'))
  // "already" means it is up or on its way; ask for the real state.
  return started.state === 'running' ? parseStatusLine(await run(script, 'status')) : started
}
