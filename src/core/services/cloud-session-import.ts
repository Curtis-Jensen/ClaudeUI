import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { randomUUID } from 'crypto'
import { logger } from './logger'
import { chatDir } from './profile'
import { getCliUserAgent, usageFetcher } from './usage-fetcher'
import { localPathForKey } from './session-store-mirror'
import { loadSessionConfig, saveSessionConfig } from './ui-config'
import { emitEvent } from './sync-host'
import type { AttachmentUpload } from '../../shared/types'

/**
 * Brings Claude Code cloud sessions (claude.ai/code, started from the Claude
 * phone app) onto this computer, the way `claude --teleport` loads them, but
 * without the picker and without sending a message: every few minutes, each
 * cloud session on one of the user's GitHub repos is downloaded and written as a
 * normal transcript under the `phone-chats` folder in `~/.claude/projects`, where
 * the sidebar lists it.
 *
 * Uses the same unofficial endpoints cli.js 2.1.308 uses for teleport
 * (`/v1/code/sessions`, `/teleport-events`), so a Claude Code update can break
 * it; failures are logged and retried, never shown as errors in a chat.
 *
 * A message typed into an imported chat goes back to the cloud session instead
 * of starting a local Claude Code process, through the endpoint cli.js uses for
 * `[sendEventToRemoteSession]` (POST `/v1/code/sessions/<id>/events`). That one
 * is unofficial too. Its failures are shown in the chat, since the user is
 * waiting on them, and polling runs faster for a while so the reply arrives soon.
 *
 * Hiding an imported chat in the sidebar archives its cloud session on the next
 * poll (POST `/v1/code/sessions/<id>/archive`, as cli.js `archiveRemoteSession`
 * does), so it leaves the phone's list too. Unhiding does not bring it back there.
 * The other way round, a session archived on the phone is hidden in the sidebar.
 */

const API = 'https://api.anthropic.com'
const REPO_NAME = 'phone-chats'
const REPO_OWNER = 'Curtis-Jensen'
// Inside the Chat tab's folder, so phone chats list under Chat rather than Code.
const LOCAL_CWD = path.join(chatDir(), REPO_NAME)
const STATE_PATH = path.join(os.homedir(), '.claude', 'ui', 'cloud-imports.json')
const POLL_MS = 3 * 60_000
/** After a send: poll this often, for this long, so the reply shows up soon. */
const FAST_POLL_MS = 10_000
const FAST_POLL_FOR_MS = 5 * 60_000
const ENTRY_TYPES = new Set(['user', 'assistant', 'attachment', 'system'])

interface CloudSession {
  id: string
  title?: string
  last_event_at?: string
  session_status?: string
  config?: { sources?: Array<{ type?: string; url?: string }> }
}

/**
 * Per cloud session: the local transcript id it was written under, how fresh it was,
 * and whether it was archived on claude.ai because it was hidden here.
 */
type ImportState = Record<string, { localId: string; lastEventAt?: string; archived?: boolean }>

/** Claude Code's folder name for a working directory. */
function projectKeyFor(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, '-')
}

function readState(): ImportState {
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')) as ImportState
  } catch {
    return {}
  }
}

function writeState(state: ImportState): void {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2))
}

function organizationUuid(): string | null {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude.json'), 'utf8')) as {
      oauthAccount?: { organizationUuid?: string }
    }
    return cfg.oauthAccount?.organizationUuid ?? null
  } catch {
    return null
  }
}

/**
 * A session on one of the user's own GitHub repos: `phone-chats`, or a repo a phone
 * chat made for its project (an Android app gets its own repo to build in).
 */
function isOwnRepo(s: CloudSession): boolean {
  return (s.config?.sources ?? []).some(
    (src) =>
      src.type === 'git_repository' &&
      new RegExp(`github\\.com/${REPO_OWNER}/[^/]+?(\\.git)?/?$`, 'i').test(src.url ?? '')
  )
}

/** A transcript's parsed entries, skipping a torn last line. */
function readEntries(file: string): Array<Record<string, unknown>> {
  if (!fs.existsSync(file)) return []
  const out: Array<Record<string, unknown>> = []
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue
    try {
      out.push(JSON.parse(line) as Record<string, unknown>)
    } catch {
      /* a torn last line */
    }
  }
  return out
}

/**
 * Cloud events carry no `userType`, but the sidebar and the transcript reader
 * only take a user entry marked `external` (as cli.js marks every one it writes).
 * Without it the chat lists with no folder, so its input box stays off, and the
 * user's own messages are missing from it.
 */
function withUserType(e: Record<string, unknown>): Record<string, unknown> {
  return e.type === 'user' && e.userType === undefined ? { ...e, userType: 'external' } : e
}

/**
 * A message's content: plain text alone, or image and PDF blocks followed by
 * the text, built the way a local Claude chat sends them.
 */
function messageContent(
  text: string,
  attachments: AttachmentUpload[]
): string | Array<Record<string, unknown>> {
  if (attachments.length === 0) return text
  const blocks: Array<Record<string, unknown>> = attachments.map((att) => ({
    type: att.mediaType === 'application/pdf' ? 'document' : 'image',
    source: { type: 'base64', media_type: att.mediaType, data: att.base64Data }
  }))
  if (text) blocks.push({ type: 'text', text })
  return blocks
}

export class CloudSessionImport {
  private running = false
  private timer: ReturnType<typeof setTimeout> | null = null
  /** Poll at {@link FAST_POLL_MS} until this time (ms), after a send. */
  private fastUntil = 0
  /** Transcripts already checked for {@link withUserType} since start. */
  private stamped = new Set<string>()

  private headers(token: string, org: string | null): Record<string, string> {
    return {
      'User-Agent': getCliUserAgent(),
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
      'anthropic-client-platform': 'claude_code_cli',
      ...(org ? { 'x-organization-uuid': org } : {})
    }
  }

  private async getJson<T>(url: string, headers: Record<string, string>): Promise<T> {
    const res = await fetch(url, { headers })
    if (!res.ok) throw new Error(`${res.status} from ${new URL(url).pathname}`)
    return (await res.json()) as T
  }

  /** The session's transcript entries, oldest first, as teleport collects them. */
  private async fetchEntries(
    id: string,
    headers: Record<string, string>
  ): Promise<Array<Record<string, unknown>>> {
    const out: Array<Record<string, unknown>> = []
    let cursor: string | null = null
    for (let page = 0; page < 100; page++) {
      const url = new URL(`${API}/v1/code/sessions/${encodeURIComponent(id)}/teleport-events`)
      url.searchParams.set('limit', '1000')
      if (cursor) url.searchParams.set('cursor', cursor)
      const body = await this.getJson<{
        data?: Array<{ payload?: Record<string, unknown> | null }>
        next_cursor?: string | null
      }>(url.toString(), headers)
      for (const ev of body.data ?? []) {
        const p = ev.payload
        if (p && ENTRY_TYPES.has(String(p.type)) && !p.isSidechain) out.push(p)
      }
      cursor = body.next_cursor ?? null
      if (!cursor) break
    }
    return out
  }

  /** Import new and updated phone-chats sessions once. Returns how many files changed. */
  async importOnce(): Promise<number> {
    const token = await usageFetcher.activeAccessToken()
    if (!token) return 0
    const org = organizationUuid()
    const headers = this.headers(token, org)
    const list = await this.getJson<{ data?: CloudSession[] }>(`${API}/v1/code/sessions`, headers)
    const state = readState()
    let changed = 0

    for (const { localId } of Object.values(state)) this.stampUserType(localId)
    await this.archiveHidden(state, headers)
    await this.hideArchived(state, list.data ?? [], headers)

    for (const s of (list.data ?? []).filter(isOwnRepo)) {
      const known = state[s.id]
      if (known?.archived || (known && known.lastEventAt === s.last_event_at)) continue
      // An archived session never seen here stays out, rather than arriving only to be hidden.
      if (!known && s.session_status === 'archived') continue
      const localId = known?.localId ?? randomUUID()
      const file = this.transcriptPath(localId)
      if (!file) continue

      const entries = (await this.fetchEntries(s.id, headers)).map((e): Record<string, unknown> =>
        withUserType({ ...e, sessionId: localId, cwd: LOCAL_CWD })
      )
      // A chat continued here already holds every cloud entry it started from;
      // only the ones it lacks (new phone messages) are added. A message sent from
      // here was written locally under the uuid it was sent with, so its echo is skipped.
      const have = new Set<string>()
      for (const e of readEntries(file)) if (typeof e.uuid === 'string') have.add(e.uuid)
      const fresh = entries.filter((e) => typeof e.uuid !== 'string' || !have.has(e.uuid))
      const lines = fresh.map((e) => JSON.stringify(e))
      if (!known && s.title)
        lines.push(
          JSON.stringify({ type: 'ai-title', aiTitle: `📱 ${s.title}`, sessionId: localId })
        )
      if (lines.length > 0) {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.appendFileSync(file, lines.join('\n') + '\n')
        changed++
      }
      state[s.id] = { localId, lastEventAt: s.last_event_at }
    }
    writeState(state)
    return changed
  }

  /**
   * Archive on claude.ai every imported chat hidden in the sidebar, marking each in
   * `state`. 409 means it was already archived. Other failures are logged and retried
   * on the next poll, without stopping the import.
   */
  private async archiveHidden(state: ImportState, headers: Record<string, string>): Promise<void> {
    const hidden = new Set(loadSessionConfig().hiddenSessions ?? [])
    for (const [cloudId, entry] of Object.entries(state)) {
      if (entry.archived || !hidden.has(entry.localId)) continue
      try {
        const res = await fetch(
          `${API}/v1/code/sessions/${encodeURIComponent(cloudId)}/archive`,
          { method: 'POST', headers, body: '{}' }
        )
        if (res.ok || res.status === 409) {
          entry.archived = true
          logger.info('CloudImport', `archived hidden phone chat ${cloudId}`)
        } else {
          logger.warn('CloudImport', `archive ${cloudId} answered ${res.status}`)
        }
      } catch (err) {
        logger.warn(
          'CloudImport',
          `archive ${cloudId} failed: ${err instanceof Error ? err.message : String(err)}`
        )
      }
    }
  }

  /**
   * Hide in the sidebar every imported chat archived on the phone, marking each
   * `archived` in `state` so it is not imported again. The list may leave archived
   * sessions out, so one missing from it is looked up by id; a failed lookup is
   * retried next poll.
   */
  private async hideArchived(
    state: ImportState,
    listed: CloudSession[],
    headers: Record<string, string>
  ): Promise<void> {
    const byId = new Map(listed.map((s) => [s.id, s]))
    const toHide: string[] = []
    for (const [cloudId, entry] of Object.entries(state)) {
      if (entry.archived) continue
      let status = byId.get(cloudId)?.session_status
      if (!byId.has(cloudId)) {
        try {
          status = (
            await this.getJson<CloudSession>(
              `${API}/v1/code/sessions/${encodeURIComponent(cloudId)}`,
              headers
            )
          ).session_status
        } catch (err) {
          logger.warn(
            'CloudImport',
            `status of ${cloudId} failed: ${err instanceof Error ? err.message : String(err)}`
          )
          continue
        }
      }
      if (status !== 'archived') continue
      entry.archived = true
      toHide.push(entry.localId)
      logger.info('CloudImport', `hid phone chat ${cloudId}, archived on the phone`)
    }
    if (toHide.length === 0) return
    const current = loadSessionConfig().hiddenSessions ?? []
    const hiddenSessions = [...current, ...toHide.filter((id) => !current.includes(id))]
    saveSessionConfig({ hiddenSessions })
    // Our own write is skipped by the config watcher, so tell the windows directly.
    emitEvent('config:sessions-changed', [{ hiddenSessions }])
  }

  /** The imported chat's transcript file, or null for an id that cannot be one. */
  private transcriptPath(localId: string): string | null {
    return localPathForKey({ projectKey: projectKeyFor(LOCAL_CWD), sessionId: localId })
  }

  /** Mark an earlier import's user entries `external` ({@link withUserType}), once per run. */
  private stampUserType(localId: string): void {
    const file = this.transcriptPath(localId)
    if (!file || this.stamped.has(file)) return
    this.stamped.add(file)
    const entries = readEntries(file)
    if (!entries.some((e) => withUserType(e) !== e)) return
    // Written beside it and renamed, so a reader never sees a half-written file.
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, entries.map((e) => JSON.stringify(withUserType(e))).join('\n') + '\n')
    fs.renameSync(tmp, file)
  }

  /** The cloud session an imported chat came from, or null for any other chat. */
  cloudIdFor(localId: string): string | null {
    for (const [cloudId, v] of Object.entries(readState()))
      if (v.localId === localId) return cloudId
    return null
  }

  /** Where every imported chat's transcript lives, for watching it. */
  transcriptLocation(): { projectKey: string; cwd: string } {
    return { projectKey: projectKeyFor(LOCAL_CWD), cwd: LOCAL_CWD }
  }

  /**
   * Send `text` into the cloud session the chat `localId` was imported from.
   * Resolves false when `localId` is not an imported chat (the caller sends it
   * the usual way). On success the message is added to the local transcript at
   * once and polling speeds up for the reply. Throws a readable error otherwise.
   */
  async sendMessage(
    localId: string,
    text: string,
    attachments: AttachmentUpload[] = []
  ): Promise<boolean> {
    const cloudId = this.cloudIdFor(localId)
    if (!cloudId) return false
    const token = await usageFetcher.activeAccessToken()
    if (!token)
      throw new Error('Not signed in to Claude, so the message could not reach the phone chat.')

    const uuid = randomUUID()
    const content = messageContent(text, attachments)
    const body = {
      events: [
        {
          payload: {
            uuid,
            session_id: cloudId,
            type: 'user',
            parent_tool_use_id: null,
            message: { role: 'user', content }
          }
        }
      ]
    }
    let res: Response
    try {
      res = await fetch(`${API}/v1/code/sessions/${encodeURIComponent(cloudId)}/events`, {
        method: 'POST',
        headers: this.headers(token, organizationUuid()),
        body: JSON.stringify(body)
      })
    } catch (err) {
      throw new Error(
        `Could not reach claude.ai to send to the phone chat: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err }
      )
    }
    if (!res.ok) {
      const detail = await res
        .json()
        .then((j: { error?: { message?: string } }) => j.error?.message ?? '')
        .catch(() => '')
      const why =
        res.status === 403
          ? 'claude.ai refused it (403). The cloud session may only take messages from a trusted device; send it from the phone instead.'
          : `claude.ai answered ${res.status}.`
      throw new Error(
        `The message did not reach the phone chat: ${why}${detail ? ` (${detail})` : ''}`
      )
    }

    const file = this.transcriptPath(localId)
    if (file) {
      const last = readEntries(file).findLast((e) => typeof e.uuid === 'string')
      const entry = {
        type: 'user',
        parentUuid: last?.uuid ?? null,
        isSidechain: false,
        userType: 'external',
        message: { role: 'user', content },
        uuid,
        timestamp: new Date().toISOString(),
        sessionId: localId,
        cwd: LOCAL_CWD
      }
      fs.appendFileSync(file, JSON.stringify(entry) + '\n')
    }
    this.pollFast()
    return true
  }

  /** Poll every {@link FAST_POLL_MS} for the next {@link FAST_POLL_FOR_MS}. */
  pollFast(): void {
    this.fastUntil = Date.now() + FAST_POLL_FOR_MS
    this.schedule(FAST_POLL_MS)
  }

  private schedule(delayMs: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.run(), delayMs)
    this.timer.unref?.()
  }

  private run(): void {
    if (this.running) return
    this.running = true
    this.importOnce()
      .then((n) => {
        if (n > 0) logger.info('CloudImport', `brought in ${n} phone chat(s)`)
      })
      .catch((err) =>
        logger.warn(
          'CloudImport',
          `import failed: ${err instanceof Error ? err.message : String(err)}`
        )
      )
      .finally(() => {
        this.running = false
        this.schedule(Date.now() < this.fastUntil ? FAST_POLL_MS : POLL_MS)
      })
  }

  /** Import now, then every few minutes. */
  start(): void {
    this.run()
  }
}

export const cloudSessionImport = new CloudSessionImport()
