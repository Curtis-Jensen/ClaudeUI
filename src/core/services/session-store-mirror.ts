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
const PROJECTS_ROOT = path.join(os.homedir(), '.claude', 'projects')
const TABLE = 'claude_session_entries'
const FLUSH_DELAY_MS = 500
const PULL_INTERVAL_MS = 60_000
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

/**
 * Where a store key's transcript lives under `root`, or null when the key
 * would escape it. Keys come from the shared database, so they are checked
 * like any other untrusted path.
 */
export function localPathForKey(key: SessionStoreKey, root: string = PROJECTS_ROOT): string | null {
  const bad = (segment: string): boolean => !segment || segment === '.' || segment === '..' || /[\\/]/.test(segment)
  if (bad(key.projectKey) || bad(key.sessionId)) return null
  const sub = key.subpath === undefined ? [] : key.subpath.split('/')
  if (sub.some(bad)) return null
  const file =
    sub.length === 0
      ? path.join(root, key.projectKey, `${key.sessionId}.jsonl`)
      : path.join(root, key.projectKey, key.sessionId, ...sub.slice(0, -1), `${sub[sub.length - 1]}.jsonl`)
  return file.startsWith(root + path.sep) ? file : null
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

  /**
   * Write every transcript the store has and this computer lacks (a chat
   * started on the phone) into the projects folder, where the sidebar's
   * watcher picks it up like any other chat. Existing files are never touched.
   * Returns how many files were written.
   */
  async pullMissing(root: string = PROJECTS_ROOT): Promise<number> {
    if (!this.enabled() || !this.sql) return 0
    const sql = this.sql
    const keys = await sql<{ project_key: string; session_id: string; subpath: string | null }[]>`
      select project_key, session_id, subpath from ${sql(TABLE)} group by 1, 2, 3`
    let written = 0
    for (const row of keys) {
      const key: SessionStoreKey = {
        projectKey: row.project_key,
        sessionId: row.session_id,
        ...(row.subpath === null ? {} : { subpath: row.subpath })
      }
      const file = localPathForKey(key, root)
      if (!file || fs.existsSync(file)) continue
      const entries = await sql<{ entry: unknown }[]>`
        select entry from ${sql(TABLE)}
        where project_key = ${key.projectKey} and session_id = ${key.sessionId}
          and subpath is not distinct from ${row.subpath}
        order by id`
      if (entries.length === 0) continue
      await fs.promises.mkdir(path.dirname(file), { recursive: true })
      // Write beside it and rename, so the watcher never reads a half-written file.
      const tmp = `${file}.${process.pid}.tmp`
      await fs.promises.writeFile(tmp, entries.map((r) => JSON.stringify(r.entry)).join('\n') + '\n')
      await fs.promises.rename(tmp, file)
      written++
    }
    return written
  }

  /**
   * Add messages the phone wrote to chats this computer already has: entries
   * from the last two days marked `entrypoint: "claude-phone"` whose uuid the
   * local file doesn't hold yet are appended in order. Returns how many
   * entries were added.
   */
  async pullPhoneAppends(root: string = PROJECTS_ROOT): Promise<number> {
    if (!this.enabled() || !this.sql) return 0
    const sql = this.sql
    const groups = await sql<{ project_key: string; session_id: string; entries: Array<{ uuid?: string }> }[]>`
      select project_key, session_id, json_agg(entry order by id) as entries
      from ${sql(TABLE)}
      where subpath is null
        and entry->>'entrypoint' = 'claude-phone'
        and created_at > now() - interval '2 days'
      group by 1, 2`
    let added = 0
    for (const g of groups) {
      const file = localPathForKey({ projectKey: g.project_key, sessionId: g.session_id }, root)
      if (!file || !fs.existsSync(file)) continue
      const local = new Set<string>()
      for (const line of (await fs.promises.readFile(file, 'utf8')).split('\n')) {
        if (!line) continue
        try {
          const uuid = (JSON.parse(line) as { uuid?: unknown }).uuid
          if (typeof uuid === 'string') local.add(uuid)
        } catch {
          /* a torn last line; the next pull sees it whole */
        }
      }
      const missing = g.entries.filter((e) => typeof e.uuid === 'string' && !local.has(e.uuid))
      if (missing.length === 0) continue
      await fs.promises.appendFile(file, missing.map((e) => JSON.stringify(e)).join('\n') + '\n')
      added += missing.length
    }
    return added
  }

  /** Pull once now, then every minute. Safe to call when no store is set up. */
  startPulling(): void {
    if (!this.enabled()) return
    const pull = (): void => {
      this.pullMissing()
        .then(async (n) => {
          if (n > 0) logger.info('SessionStore', `pulled ${n} transcript(s) from the store`)
          const added = await this.pullPhoneAppends()
          if (added > 0) logger.info('SessionStore', `added ${added} phone message(s) to existing chats`)
        })
        .catch((err) => logger.error('SessionStore', `pull failed: ${safeMessage(err)}`))
    }
    pull()
    setInterval(pull, PULL_INTERVAL_MS).unref?.()
  }

  /**
   * Remove a deleted chat from the store too, or the next pull would bring it
   * back. Pass no sessionId to remove a whole project.
   */
  async forget(projectKey: string, sessionId?: string): Promise<void> {
    if (!this.enabled() || !this.sql) return
    for (const [id, slot] of this.pending) {
      if (slot.key.projectKey === projectKey && (sessionId === undefined || slot.key.sessionId === sessionId)) {
        this.pending.delete(id)
      }
    }
    try {
      if (sessionId === undefined) {
        await this.sql`delete from ${this.sql(TABLE)} where project_key = ${projectKey}`
      } else {
        await this.sql`delete from ${this.sql(TABLE)}
          where project_key = ${projectKey} and session_id = ${sessionId}`
      }
    } catch (err) {
      logger.error('SessionStore', `delete failed: ${safeMessage(err)}`)
    }
  }
}

export const sessionStoreMirror = new SessionStoreMirror()
