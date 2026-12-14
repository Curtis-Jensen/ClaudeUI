import * as fs from 'fs'
import * as path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { query as sdkQuery } from '../sdk'
import { ensureHostTokenFresh } from '../sdk/host-token'
import { locateBunClaude } from '../sdk/locate'
import { getSdkExecutableOpts } from './claude-session'
import { logger } from './logger'
import { PERSISTED_SESSIONS_DIR } from './persisted-sessions-dir'
import { chatDir } from './profile'

/**
 * "Send to phone": moves a desktop chat into the `phone-chats` repo so it can go
 * on from the Claude phone app. Three steps, the same ones done by hand on
 * 2026-12-04:
 *
 * 1. A handoff note (Goal / What we found or built / Decisions / Next step),
 *    written by one tool-less Haiku turn from the chat's text, is saved to
 *    `~/Tools/claude-chat/phone-chats/chats/<date>-<topic>.md`.
 * 2. The note is committed and pushed to `main`, since the cloud container
 *    clones the repo from GitHub.
 * 3. `claude --cloud "<first message>"` starts a cloud session on the repo that
 *    reads the note, recaps it and asks where to pick up. cli.js refuses
 *    `--cloud` with `-p`, so it runs in a pseudo-terminal; it prints the new
 *    session's link and exits. The importer (`cloud-session-import.ts`) then
 *    brings the new chat into the sidebar.
 */

const REPO = path.join(chatDir(), 'phone-chats')
/** How much of the chat (its last characters) Haiku reads for the note. */
const MAX_CONVERSATION_CHARS = 40_000
const CLOUD_CREATE_TIMEOUT_MS = 120_000
/** After the link appears, let cli.js finish on its own before it is stopped. */
const CLOUD_EXIT_GRACE_MS = 5_000

const NOTE_SYSTEM_PROMPT = `You write handoff notes. A conversation between a user and an AI coding assistant is moving from the desktop to the user's phone, where a fresh assistant will read your note and continue it without seeing the original chat.

Write Markdown with exactly these four sections, in this order:
## Goal
## What we found or built
## Decisions
## Next step

Keep it short but complete enough to resume: name files, commands, numbers and open questions that matter. Use bullet points under each heading. Plain, professional English. Output ONLY the four sections, no title, no preamble.`

export interface SendToPhoneRequest {
  /** The desktop chat's title, emoji first when it has one. */
  title: string
  /** The chat's user and assistant text, oldest first. */
  conversationText: string
}

export interface SendToPhoneResult {
  /** The new cloud session's id (`session_…`). */
  sessionId: string
  /** The note's path inside the repo, such as `chats/2026-12-04-threads.md`. */
  noteFile: string
}

export interface SendToPhoneDeps {
  repo: string
  now: () => Date
  /** The note's four sections, or null when the model gave nothing usable. */
  summarize: (conversationText: string) => Promise<string | null>
  /** Runs git in `repo`; rejects with git's output on a non-zero exit. */
  git: (args: string[]) => Promise<string>
  /** Starts a cloud session with `prompt` as its first message, resolving its id. */
  createCloudSession: (prompt: string) => Promise<string>
}

/** `🧵 Threaded conversations!` → `threaded-conversations`; never empty. */
export function topicSlug(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/[\s-]+/g, '-')
    .slice(0, 50)
    .replace(/-+$/, '')
  return slug || 'desktop-chat'
}

/** A local `YYYY-MM-DD`, the date the repo's file names use. */
export function localDate(d: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** A `chats/<date>-<topic>[-n].md` path not yet taken in `repo`. */
export function noteFileFor(repo: string, date: string, title: string): string {
  const base = `chats/${date}-${topicSlug(title)}`
  for (let n = 1; ; n++) {
    const file = n === 1 ? `${base}.md` : `${base}-${n}.md`
    if (!fs.existsSync(path.join(repo, file))) return file
  }
}

/** The whole note: a header naming the desktop chat, then the four sections. */
export function buildNote(title: string, date: string, sections: string): string {
  return `# Handoff: ${title}\n\nSource: ClaudeUI desktop chat "${title}", moved to the phone on ${date}.\n\n${sections.trim()}\n`
}

/** The note when no summary could be made: the chat's last text, so nothing is lost. */
export function fallbackSections(conversationText: string): string {
  const tail = conversationText.slice(-6_000).trim()
  return `## Goal\n- See the end of the conversation below.\n\n## What we found or built\n- No summary could be generated. The end of the desktop chat:\n\n${tail
    .split('\n')
    .map((l) => `> ${l}`)
    .join(
      '\n'
    )}\n\n## Decisions\n- None recorded.\n\n## Next step\n- Ask the user where to pick up.`
}

/** The cloud chat's first message; its title on claude.ai comes from this. */
export function cloudPrompt(title: string, noteFile: string): string {
  const named = /^\p{Extended_Pictographic}/u.test(title) ? title : `📱 ${title}`
  return `${named}: read ${noteFile}, give me a short recap, and ask where to pick up.`
}

/** The first `session_…` id in cli.js's terminal output, ignoring color codes. */
export function parseCloudSessionId(output: string): string | null {
  // eslint-disable-next-line no-control-regex
  const plain = output.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g, '')
  return plain.match(/\bsession_[A-Za-z0-9]{10,}/)?.[0] ?? null
}

/** Write, commit and push the note, then start the cloud chat that reads it. */
export async function sendToPhone(
  req: SendToPhoneRequest,
  deps: SendToPhoneDeps = defaultDeps()
): Promise<SendToPhoneResult> {
  const title = req.title.trim() || 'Desktop chat'
  const text = req.conversationText.slice(-MAX_CONVERSATION_CHARS)
  if (!text.trim()) throw new Error('This chat has no messages to send to the phone.')

  const date = localDate(deps.now())
  const sections = (await deps.summarize(text).catch(() => null)) ?? fallbackSections(text)
  const noteFile = noteFileFor(deps.repo, date, title)
  const notePath = path.join(deps.repo, noteFile)
  fs.mkdirSync(path.dirname(notePath), { recursive: true })
  fs.writeFileSync(notePath, buildNote(title, date, sections))

  try {
    await deps.git(['add', '--', noteFile])
    await deps.git(['commit', '-m', `Add ${title} handoff from desktop`, '--', noteFile])
    await pushWithRetry(deps.git)
  } catch (err) {
    throw new Error(
      `The handoff note was saved to ${noteFile} but could not be pushed, so the phone chat was not started: ${errText(err)}`,
      { cause: err }
    )
  }

  const sessionId = await deps.createCloudSession(cloudPrompt(title, noteFile))
  logger.info('SendToPhone', `"${title}" → ${sessionId} (${noteFile})`)
  return { sessionId, noteFile }
}

/** Push; when rejected (the phone pushed first), rebase onto it and push again. */
async function pushWithRetry(git: SendToPhoneDeps['git']): Promise<void> {
  try {
    await git(['push', 'origin', 'main'])
  } catch {
    await git(['pull', '--rebase', '--autostash', 'origin', 'main'])
    await git(['push', 'origin', 'main'])
  }
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** The note's four sections from one tool-less Haiku turn, or null. */
async function summarizeWithHaiku(conversationText: string): Promise<string | null> {
  const abort = new AbortController()
  try {
    await ensureHostTokenFresh()
    const q = sdkQuery({
      prompt: conversationText,
      options: {
        ...getSdkExecutableOpts(),
        cwd: PERSISTED_SESSIONS_DIR,
        abortController: abort,
        reloadPlugins: false,
        systemPrompt: NOTE_SYSTEM_PROMPT,
        model: 'haiku',
        maxTurns: 1,
        tools: [],
        thinking: { type: 'disabled' },
        persistSession: false
      }
    })
    let result = ''
    for await (const message of q) {
      const msg = message as Record<string, unknown> | null
      if (msg?.type !== 'assistant') continue
      const content = (msg.message as { content?: Array<{ type: string; text?: string }> })?.content
      for (const block of content ?? [])
        if (block.type === 'text' && block.text) result += block.text
    }
    return result.includes('## ') ? result.trim() : null
  } catch (err) {
    logger.error('SendToPhone', 'Failed to summarize the chat', err)
    return null
  } finally {
    abort.abort()
  }
}

async function runGit(repo: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await promisify(execFile)('git', ['-C', repo, ...args], {
      timeout: 60_000
    })
    return stdout
  } catch (err) {
    const e = err as { stderr?: string; message?: string }
    throw new Error((e.stderr || e.message || String(err)).trim(), { cause: err })
  }
}

/**
 * Run `claude --cloud <prompt>` in the repo inside a pseudo-terminal and resolve
 * the session id it prints. cli.js exits by itself after printing it; if it has
 * not a few seconds later, it is stopped (the session already exists by then).
 */
function createCloudSessionWithCli(repo: string, prompt: string): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const nodePty = require('node-pty') as typeof import('node-pty')
  return new Promise((resolve, reject) => {
    let output = ''
    let found: string | null = null
    let settled = false
    const pty = nodePty.spawn(locateBunClaude(), ['--cloud', prompt], {
      name: 'xterm-256color',
      cols: 200,
      rows: 50,
      cwd: repo,
      env: { ...process.env } as Record<string, string>
    })
    const finish = (err: Error | null): void => {
      if (settled) return
      settled = true
      clearTimeout(deadline)
      try {
        pty.kill()
      } catch {
        /* already gone */
      }
      if (found) resolve(found)
      else reject(err ?? new Error('claude --cloud ended without a session link'))
    }
    const deadline = setTimeout(
      () => finish(new Error('claude --cloud did not create a session within 2 minutes')),
      CLOUD_CREATE_TIMEOUT_MS
    )
    pty.onData((chunk) => {
      output += chunk
      if (found) return
      found = parseCloudSessionId(output)
      if (found) setTimeout(() => finish(null), CLOUD_EXIT_GRACE_MS)
    })
    pty.onExit(({ exitCode }) => {
      if (!found)
        logger.warn('SendToPhone', `claude --cloud exited ${exitCode}: ${output.slice(-2_000)}`)
      finish(
        found ? null : new Error(`claude --cloud exited (${exitCode}) without creating a session`)
      )
    })
  })
}

function defaultDeps(): SendToPhoneDeps {
  return {
    repo: REPO,
    now: () => new Date(),
    summarize: summarizeWithHaiku,
    git: (args) => runGit(REPO, args),
    createCloudSession: (prompt) => createCloudSessionWithCli(REPO, prompt)
  }
}
