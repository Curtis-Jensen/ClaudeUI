/**
 * claudeui:// links, such as the Daily Board's "Ask Claude" button.
 *
 * macOS only hands a URL scheme to an app bundle that declares it, and the dev app runs the
 * stock Electron.app, so the scheme belongs to `~/Applications/ClaudeUI Links.app`: a small
 * AppleScript app (scripts/claudeui-links/) that writes each link into
 * `~/.claude/ui/link-inbox/` as its own file and brings ClaudeUI forward. The desktop sidebar
 * polls takeLinkRequests(), which reads and deletes those files.
 *
 *   claudeui://new?prompt=<text>&cwd=<folder>
 *
 * opens a new thread in that folder with the prompt waiting in the composer. Nothing is sent
 * on its own: any web page can open a link, so the user reads it and presses Enter.
 */

import { readdir, readFile, rm, stat } from 'fs/promises'
import { homedir } from 'os'
import { isAbsolute, join } from 'path'
import type { LinkRequest } from '../../shared/types'

/** A link clicked while ClaudeUI was closed long ago is stale by the time it opens. */
const MAX_AGE_MS = 10 * 60_000
const MAX_PROMPT_CHARS = 20_000

const inboxDir = (): string => join(homedir(), '.claude', 'ui', 'link-inbox')

/** The prompt and the raw folder of a `claudeui://new` link, or null for anything else. */
export function parseLink(text: string): { prompt: string; cwd: string | null } | null {
  let url: URL
  try {
    url = new URL(text.trim())
  } catch {
    return null
  }
  // `claudeui://new?…` parses with "new" as the host; `claudeui:new?…` as the path.
  const action = url.host || url.pathname.replace(/^\/+/, '')
  if (url.protocol !== 'claudeui:' || action !== 'new') return null
  const prompt = (url.searchParams.get('prompt') ?? '').slice(0, MAX_PROMPT_CHARS)
  if (!prompt.trim()) return null
  return { prompt, cwd: url.searchParams.get('cwd') || null }
}

/** The folder with `~` expanded, or null when it is not an existing folder. */
async function existingFolder(raw: string | null): Promise<string | null> {
  if (!raw) return null
  const path = raw === '~' || raw.startsWith('~/') ? join(homedir(), raw.slice(1)) : raw
  if (!isAbsolute(path)) return null
  const info = await stat(path).catch(() => null)
  return info?.isDirectory() ? path : null
}

/** Every link waiting in the inbox, oldest first. Each file is deleted once read. */
export async function takeLinkRequests(): Promise<LinkRequest[]> {
  const dir = inboxDir()
  const names = await readdir(dir).catch(() => [] as string[])
  const files = await Promise.all(
    names.map(async (name) => {
      const path = join(dir, name)
      const info = await stat(path).catch(() => null)
      return info?.isFile() ? { path, writtenAt: info.mtimeMs } : null
    })
  )
  const requests: LinkRequest[] = []
  for (const file of files.filter((f) => f !== null).sort((a, b) => a.writtenAt - b.writtenAt)) {
    const text = await readFile(file.path, 'utf8').catch(() => '')
    await rm(file.path, { force: true })
    if (Date.now() - file.writtenAt > MAX_AGE_MS) continue
    const link = parseLink(text)
    if (link) requests.push({ prompt: link.prompt, cwd: await existingFolder(link.cwd) })
  }
  return requests
}
