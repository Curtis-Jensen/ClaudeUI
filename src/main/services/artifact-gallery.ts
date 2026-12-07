/**
 * The Artifacts page: every artifact published from any Claude chat on this
 * machine, with a screenshot of each.
 *
 * The list comes from the Claude transcripts (`~/.claude/projects/<project>/<sid>.jsonl`):
 * a successful Artifact publish leaves a tool result reading
 * "Published <local file> at https://claude.ai/artifact/<id>". Each transcript is
 * cached by size and mtime, so after the first scan only chats that changed are reread.
 *
 * Screenshots are taken by loading the local file in a hidden offscreen window and
 * kept as JPEGs in `~/.claude/ui/artifact-thumbs/`, retaken when the file changes.
 * A file that is gone (a wiped scratchpad) keeps its last screenshot; with none kept,
 * the page is rebuilt from the chat's own Write and Edit calls and that is screenshotted.
 *
 * Artifacts made on the web or phone come from a one-time import of claude.ai's
 * list into `~/.claude/ui/artifact-library/` (see readLibrary).
 */

import { BrowserWindow } from 'electron'
import { createHash } from 'crypto'
import { createReadStream } from 'fs'
import { mkdir, readFile, readdir, stat, writeFile } from 'fs/promises'
import { homedir } from 'os'
import { basename, dirname, extname, join } from 'path'
import { createInterface } from 'readline'
import type { ArtifactGalleryItem } from '../../shared/types'

const PUBLISHED =
  /^Published (\/[^\n]+?) at (https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9_-]+)/

interface ToolResult {
  type?: string
  content?: string | { type?: string; text?: string }[]
}
const TITLE_TAG = /<title[^>]*>([^<]*)<\/title>/i

/** How long a page gets to draw (scripts, fonts, canvas games) before its screenshot. */
const SETTLE_MS = 1500
const LOAD_TIMEOUT_MS = 10_000
const THUMB_WIDTH = 640

interface Published {
  path: string
  url: string
  sessionId: string
  cwd: string
  publishedAt: number
}

interface Found extends Published {
  /** The transcript that published it, to rebuild the page from if the file is gone. */
  transcript: string
}

const projectsRoot = (): string => join(homedir(), '.claude', 'projects')
const thumbsDir = (): string => join(homedir(), '.claude', 'ui', 'artifact-thumbs')

/** Publishes found in one transcript's text, oldest first. */
export function parsePublishedLines(lines: Iterable<string>): Published[] {
  const found: Published[] = []
  for (const line of lines) {
    if (!line.includes('Published /')) continue
    let entry: {
      type?: string
      timestamp?: string
      sessionId?: string
      cwd?: string
      message?: { content?: unknown }
    }
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (entry.type !== 'user' || !Array.isArray(entry.message?.content)) continue
    for (const block of entry.message.content as ToolResult[]) {
      if (block?.type !== 'tool_result') continue
      const text =
        typeof block.content === 'string'
          ? block.content
          : Array.isArray(block.content)
            ? (block.content.find((c) => c?.type === 'text')?.text ?? '')
            : ''
      // A real publish result opens with these words; a file or chat that only
      // mentions them (a test, a transcript read back) does not.
      const m = text.startsWith('Published /') ? PUBLISHED.exec(text) : null
      if (!m) continue
      found.push({
        path: m[1],
        url: m[2],
        sessionId: entry.sessionId ?? '',
        cwd: entry.cwd ?? '',
        publishedAt: Date.parse(entry.timestamp ?? '') || 0
      })
    }
  }
  return found
}

interface ToolUse {
  type?: string
  name?: string
  input?: {
    file_path?: string
    content?: string
    old_string?: string
    new_string?: string
    replace_all?: boolean
  }
}

/**
 * The file's text as the chat last left it: its latest Write with every later Edit
 * applied, or null when the chat never wrote it whole.
 */
export function rebuildFromLines(lines: Iterable<string>, path: string): string | null {
  let text: string | null = null
  for (const line of lines) {
    if (!line.includes('"tool_use"')) continue
    let blocks: ToolUse[]
    try {
      const content = JSON.parse(line)?.message?.content
      blocks = Array.isArray(content) ? content : []
    } catch {
      continue
    }
    for (const b of blocks) {
      if (b.type !== 'tool_use' || b.input?.file_path !== path) continue
      const { content, old_string: from, new_string: to = '', replace_all: all } = b.input
      if (b.name === 'Write' && typeof content === 'string') text = content
      else if (b.name === 'Edit' && text !== null && from) {
        text = all ? text.split(from).join(to) : text.replace(from, () => to)
      }
    }
  }
  return text
}

async function readMatchingLines(file: string, needle: string): Promise<string[]> {
  const lines: string[] = []
  const rl = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity })
  for await (const line of rl) if (line.includes(needle)) lines.push(line)
  return lines
}

/** Only files a transcript says were published may be loaded for a screenshot. */
let known = new Map<string, Found>()

const transcriptCache = new Map<string, { size: number; mtimeMs: number; found: Found[] }>()

async function scanTranscript(file: string): Promise<Found[]> {
  const s = await stat(file)
  const cached = transcriptCache.get(file)
  if (cached && cached.size === s.size && cached.mtimeMs === s.mtimeMs) return cached.found
  const lines = await readMatchingLines(file, 'Published /')
  const found = parsePublishedLines(lines).map((p) => ({ ...p, transcript: file }))
  transcriptCache.set(file, { size: s.size, mtimeMs: s.mtimeMs, found })
  return found
}

/** Gone files' text, rebuilt from their chat once per publish. */
const rebuiltText = new Map<string, string>()

/** The page's source: the file itself, or for a gone file the chat's last version of it. */
async function pageText(item: Found, exists: boolean): Promise<string> {
  if (exists) return readFile(item.path, 'utf8').catch(() => '')
  const key = `${item.url} ${item.publishedAt}`
  if (!rebuiltText.has(key)) {
    const lines = await readMatchingLines(item.transcript, item.path).catch(() => [])
    rebuiltText.set(key, rebuildFromLines(lines, item.path) ?? '')
  }
  return rebuiltText.get(key) ?? ''
}

/** The page's <title>, else the file name (or its folder's, for an index.html). */
function titleFrom(html: string, path: string): string {
  const title = html.match(TITLE_TAG)?.[1]?.trim()
  if (title) return title
  const name = basename(path).replace(/\.[^.]+$/, '')
  return name === 'index' ? basename(dirname(path)) : name
}

const GAME_WORDS =
  /\b(game ?over|score|lives|enemy|enemies|player|boss|wave|spawn|health|hp|you win|you lose|play again|new game|level up|level \d|turn|win|lose)\b/gi
const GAME_TITLE = /\b(game|arena|brawl|rpg|survival)\b/i
const TOOL_TITLE = /\b(fitter|wiring|map|atlas|dashboard|tracker|review|outage|lineup|prompt)\b/i

/**
 * A guess at whether a page is a game, tuned on Curtis's 131 artifacts. A game
 * draws on a canvas every frame and either reads the keyboard and says at least
 * one game word (score, lives, enemy, turn...) or says three of them; a page that
 * talks like a game in eight different ways (a chess or board game) counts too.
 * The card's own toggle fixes a wrong guess.
 */
export function looksLikeGame(html: string, title: string): boolean {
  if (GAME_TITLE.test(title)) return true
  if (TOOL_TITLE.test(title)) return false
  const words = new Set((html.match(GAME_WORDS) ?? []).map((w) => w.toLowerCase())).size
  if (words >= 8) return true
  const isDrawLoop = /<canvas/i.test(html) && html.includes('requestAnimationFrame')
  if (!isDrawLoop) return false
  return html.includes('keydown') ? words >= 1 : words >= 3
}

export async function listArtifacts(): Promise<ArtifactGalleryItem[]> {
  const files: string[] = []
  const projects = await readdir(projectsRoot()).catch(() => [] as string[])
  for (const project of projects) {
    const dir = join(projectsRoot(), project)
    const names = await readdir(dir).catch(() => [] as string[])
    for (const name of names) if (name.endsWith('.jsonl')) files.push(join(dir, name))
  }

  // One card per claude.ai link (republishing keeps it), dated by its latest publish.
  const byUrl = new Map<string, Found>()
  for (const file of files) {
    const found = await scanTranscript(file).catch(() => [] as Found[])
    for (const p of found) {
      const prev = byUrl.get(p.url)
      if (!prev || p.publishedAt >= prev.publishedAt) byUrl.set(p.url, p)
    }
  }

  const library = await readLibrary()
  const libraryTitles = new Map<string, string>()
  for (const entry of library) {
    // A chat may have linked it by its long id; that card becomes this one.
    const alias = entry.codeUrl ? byUrl.get(entry.codeUrl) : undefined
    if (alias && entry.codeUrl) {
      byUrl.delete(entry.codeUrl)
      if (!byUrl.has(entry.url)) byUrl.set(entry.url, { ...alias, url: entry.url })
    }
    const local = byUrl.get(entry.url)
    libraryTitles.set(entry.url, entry.title)
    const isLocalGone = local && !(await isFile(local.path))
    // A chat's own copy keeps its chat and project; a gone one borrows the saved page.
    if (!local || isLocalGone) {
      byUrl.set(entry.url, {
        path: entry.path,
        url: entry.url,
        sessionId: local?.sessionId ?? '',
        cwd: local?.cwd ?? '',
        publishedAt: local?.publishedAt ?? entry.updatedAt,
        transcript: ''
      })
    }
  }

  known = new Map([...byUrl.values()].map((p) => [p.path, p]))
  const items = await Promise.all(
    [...byUrl.values()].map(async (found): Promise<ArtifactGalleryItem> => {
      const { transcript: _, ...p } = found
      const exists = await isFile(p.path)
      const html = await pageText(found, exists)
      const title = libraryTitles.get(p.url) ?? titleFrom(html, p.path)
      return { ...p, title, exists, isGame: looksLikeGame(html, title) }
    })
  )
  return items.sort((a, b) => b.publishedAt - a.publishedAt)
}

const isFile = (path: string): Promise<boolean> =>
  stat(path)
    .then((s) => s.isFile())
    .catch(() => false)

interface LibraryEntry {
  url: string
  /** The same artifact's claude.ai/code/artifact/<uuid> link, when known. */
  codeUrl?: string
  title: string
  path: string
  updatedAt: number
}

/**
 * Artifacts imported from claude.ai (`~/.claude/ui/artifact-library/`): an
 * `index.json` listing `{ id, uuid?, title, updated }`, and each page saved as
 * `<id>/index.html`. It covers artifacts made on the web or phone, which no
 * transcript on this machine mentions. Entries whose page is missing are left out.
 */
async function readLibrary(): Promise<LibraryEntry[]> {
  const dir = join(homedir(), '.claude', 'ui', 'artifact-library')
  let index: { artifacts?: { id?: string; uuid?: string; title?: string; updated?: string }[] }
  try {
    index = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8'))
  } catch {
    return []
  }
  const entries: LibraryEntry[] = []
  for (const a of index.artifacts ?? []) {
    if (!a.id || !/^[A-Za-z0-9_-]+$/.test(a.id)) continue
    const path = join(dir, a.id, 'index.html')
    if (!(await isFile(path))) continue
    entries.push({
      url: `https://claude.ai/artifact/${a.id}`,
      codeUrl: a.uuid ? `https://claude.ai/code/artifact/${a.uuid}` : undefined,
      title: a.title ?? a.id,
      path,
      updatedAt: Date.parse(a.updated ?? '') || 0
    })
  }
  return entries
}

/** How often the background pass looks for new artifacts to screenshot. */
const WARM_EVERY_MS = 15 * 60_000
let isWarmerStarted = false

/**
 * Screenshots every artifact in the background, so the page opens with its
 * pictures ready: once shortly after launch, then every 15 minutes. Already
 * screenshotted ones cost a stat each.
 */
export function startArtifactThumbnailWarmer(firstDelayMs = 60_000): void {
  // The window's handlers are registered again when macOS reopens it.
  if (isWarmerStarted) return
  isWarmerStarted = true
  const pass = async (): Promise<void> => {
    const items = await listArtifacts().catch(() => [] as ArtifactGalleryItem[])
    for (const item of items) await getArtifactThumbnail(item.path).catch(() => undefined)
  }
  setTimeout(() => {
    void pass()
    setInterval(() => void pass(), WARM_EVERY_MS)
  }, firstDelayMs)
}

const thumbPath = (path: string): string =>
  join(thumbsDir(), `${createHash('sha1').update(path).digest('hex')}.jpg`)

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

async function capture(path: string): Promise<Buffer> {
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 800,
    webPreferences: {
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      partition: 'artifact-thumbs'
    }
  })
  try {
    // A screenshot must not play a game's music or open anything.
    win.webContents.setAudioMuted(true)
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    // A page whose scripts or fonts fail to load can still draw something worth showing.
    await Promise.race([win.loadFile(path).catch(() => undefined), wait(LOAD_TIMEOUT_MS)])
    await wait(SETTLE_MS)
    const image = await win.webContents.capturePage()
    return image.resize({ width: THUMB_WIDTH, quality: 'good' }).toJPEG(80)
  } finally {
    win.destroy()
  }
}

// One screenshot at a time: each is a whole hidden browser page.
let queue: Promise<unknown> = Promise.resolve()

/** A data URL of the artifact's screenshot, taken now if the file is newer than the last one. */
export async function getArtifactThumbnail(
  path: string
): Promise<{ src: string } | { error: string }> {
  const item = known.get(path)
  if (!item) return { error: 'Not a published artifact' }
  const [source, thumb] = await Promise.all([
    stat(path).catch(() => null),
    stat(thumbPath(path)).catch(() => null)
  ])
  const isFresh = thumb && (!source || thumb.mtimeMs >= source.mtimeMs)
  if (!isFresh) {
    const job = queue.then(async () => {
      let target = path
      if (!source?.isFile()) {
        const text = rebuildFromLines(await readMatchingLines(item.transcript, path), path)
        if (text === null) throw new Error('The file is gone and the chat never wrote it whole')
        // Same extension, so a .md still loads as text and an .html as a page.
        target = thumbPath(path).replace(/\.jpg$/, extname(path) || '.html')
        await mkdir(thumbsDir(), { recursive: true })
        await writeFile(target, text)
      }
      const jpeg = await capture(target)
      await mkdir(thumbsDir(), { recursive: true })
      await writeFile(thumbPath(path), jpeg)
    })
    queue = job.catch(() => undefined)
    try {
      await job
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) }
    }
  }
  const jpeg = await readFile(thumbPath(path))
  return { src: `data:image/jpeg;base64,${jpeg.toString('base64')}` }
}
