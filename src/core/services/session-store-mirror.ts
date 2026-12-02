import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import postgres from 'postgres'
import { logger } from './logger'

/**
 * Mirrors Claude Code transcripts into a Postgres "mailbox" (Supabase) so a
 * chat started on one device can be resumed on another. cli.js, run with
 * `--session-mirror`, emits a `transcript_mirror` frame after each local
 * transcript write; this batches those entries into the table the Agent SDK's
 * PostgresSessionStore example uses (`claude_session_entries`).
 *
 * Off unless `~/.claude/ui/session-store.json` holds `{ "connectionString" }`.
 * The connection string carries the database password: never log it.
 */

const CONFIG_PATH = path.join(os.homedir(), '.claude', 'ui', 'session-store.json')
const TABLE = 'claude_session_entries'
const FLUSH_DELAY_MS = 500
/** Entries kept per key while the database is unreachable; older ones are dropped. */
const MAX_PENDING_PER_KEY = 5000

export interface SessionStoreKey {
  projectKey: string
  sessionId: string
  subpath?: string
}

export interface TranscriptMirrorFrame {
  type: 'transcript_mirror'
  filePath: string
  entries: unknown[]
}

/**
 * The store key for a transcript path, as the SDK derives it:
 * `<projects>/<projectKey>/<sessionId>.jsonl` is a main transcript, and
 * `<projects>/<projectKey>/<sessionId>/<rest>.jsonl` (subagents) keeps
 * `<rest>` as the subpath. Null for a path outside a `projects` folder.
 */
export function storeKeyForPath(filePath: string): SessionStoreKey | null {
  const parts = filePath.split(/[\\/]/)
  const at = parts.lastIndexOf('projects')
  if (at < 0) return null
  const rest = parts.slice(at + 1)
  if (rest.length < 2) return null
  const strip = (name: string): string => name.replace(/\.jsonl$/, '')
  if (rest.length === 2) return { projectKey: rest[0], sessionId: strip(rest[1]) }
  return {
    projectKey: rest[0],
    sessionId: rest[1],
    subpath: strip(rest.slice(2).join('/'))
  }
}

function readConnectionString(): string | null {
  try {
    const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as { connectionString?: unknown }
    return typeof cfg.connectionString === 'string' && cfg.connectionString ? cfg.connectionString : null
  } catch {
    return null
  }
}

/** A database error with anything that looks like a connection string masked. */
function safeMessage(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err)
  return text.replace(/postgres(ql)?:\/\/\S+/gi, '[connection string]')
}

class SessionStoreMirror {
  private sql: postgres.Sql | null = null
  private checked = false
  private readonly pending = new Map<string, { key: SessionStoreKey; entries: unknown[] }>()
  private timer: NodeJS.Timeout | null = null
  private flushing = false

  /** True when a mailbox is configured; read once per app run. */
  enabled(): boolean {
    if (!this.checked) {
      this.checked = true
      const url = readConnectionString()
      if (url) this.sql = postgres(url, { ssl: 'require', max: 2, idle_timeout: 30 })
    }
    return this.sql !== null
  }

  /** Queue one frame's entries; they are written shortly after, in order. */
  record(frame: TranscriptMirrorFrame): void {
    if (!this.enabled() || !Array.isArray(frame.entries) || frame.entries.length === 0) return
    const key = storeKeyForPath(frame.filePath)
    if (!key) return
    const id = `${key.projectKey}\0${key.sessionId}\0${key.subpath ?? ''}`
    const slot = this.pending.get(id) ?? { key, entries: [] }
    slot.entries.push(...frame.entries)
    if (slot.entries.length > MAX_PENDING_PER_KEY) {
      slot.entries.splice(0, slot.entries.length - MAX_PENDING_PER_KEY)
    }
    this.pending.set(id, slot)
    this.schedule(FLUSH_DELAY_MS)
  }

  private schedule(delay: number): void {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush()
    }, delay)
  }

  private async flush(): Promise<void> {
    if (this.flushing || !this.sql) return
    this.flushing = true
    try {
      for (const [id, slot] of this.pending) {
        const batch = slot.entries.slice()
        if (batch.length === 0) {
          this.pending.delete(id)
          continue
        }
        const rows = batch.map((entry) => ({
          project_key: slot.key.projectKey,
          session_id: slot.key.sessionId,
          subpath: slot.key.subpath ?? null,
          entry: this.sql!.json(entry as postgres.JSONValue)
        }))
        await this.sql`insert into ${this.sql(TABLE)} ${this.sql(rows)}`
        slot.entries.splice(0, batch.length)
        if (slot.entries.length === 0) this.pending.delete(id)
      }
    } catch (err) {
      // Keep what is pending and try again later; a dropped mirror write must
      // never disturb the chat itself.
      logger.error('SessionStore', `mirror write failed: ${safeMessage(err)}`)
      this.flushing = false
      this.schedule(10_000)
      return
    }
    this.flushing = false
    if (this.pending.size > 0) this.schedule(FLUSH_DELAY_MS)
  }
}

export const sessionStoreMirror = new SessionStoreMirror()
