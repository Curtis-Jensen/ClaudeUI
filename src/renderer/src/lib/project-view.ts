/**
 * The By project sidebar: every thread listed under the piece of work it belongs to,
 * whatever repo it runs in.
 *
 * A project is a sidebar folder (`project-folders.ts`) the user made, so filing, naming
 * and emoji work the same in both views. A thread belongs to the folder it, or the nearest
 * session up its start chain, was filed in, else the folder its repo was filed in: the
 * threads a coordinator starts join the coordinator's project without being filed one by
 * one. Everything here is a pure read over the listing, the folders and the replicated
 * session links.
 */
import type { DirectoryGroup, SessionInfo } from '../../../shared/types'
import type { ProjectFolder, ProjectFolders } from './project-folders'
import { originLinkOf, startedLinksOf, type GroupedRow, type LinkState } from './session-links'

export interface ProjectGroup {
  folder: ProjectFolder
  /** Newest activity first. */
  sessions: SessionInfo[]
  /** The newest activity of any thread in it; 0 when it has none. */
  lastActivityAt: number
}

export interface ProjectView {
  /** Projects still being worked on, most recently active first. */
  active: ProjectGroup[]
  /** Projects marked done, most recently active first. */
  done: ProjectGroup[]
  /** The threads in no project, still grouped by repo, in the order `tabDirs` had. */
  loose: DirectoryGroup[]
}

/** Start chains are short; this only stops a cycle in replicated data from looping. */
const MAX_CHAIN = 64

const repoKeyOf = (info: SessionInfo, group: DirectoryGroup): string =>
  info.projectKey || group.projectKey || group.cwd

/**
 * Which project each listed thread belongs to (session id → folder id). Threads in none
 * are left out.
 */
export function projectAssignments(
  dirs: readonly DirectoryGroup[],
  folders: ProjectFolders,
  links: LinkState
): Map<string, string> {
  const known = new Set(folders.folders.map((f) => f.id))
  const repoOf = new Map<string, string>()
  for (const group of dirs) {
    for (const info of group.sessions) repoOf.set(info.sessionId, repoKeyOf(info, group))
  }
  const valid = (folderId: string | undefined): string | undefined =>
    folderId && known.has(folderId) ? folderId : undefined
  // A thread filed by hand, or one its starter's hand-off is filed in (dragging the newest
  // coordinator brings what the first one started).
  const filed = (id: string): string | undefined => {
    for (const member of withHandoffs(id, links)) {
      const found = valid(folders.sessionAssignments[member])
      if (found) return found
    }
    return undefined
  }
  const repoFiled = (id: string): string | undefined => {
    const repo = repoOf.get(id)
    return repo ? valid(folders.assignments[repo]) : undefined
  }
  const out = new Map<string, string>()
  for (const id of repoOf.keys()) {
    // Up the start chain, a filing by hand wins over a filed repo: a coordinator's threads
    // follow it even when their repos sit in a folder of their own.
    const chain = startChain(id, links)
    const found = chain.map(filed).find(Boolean) ?? chain.map(repoFiled).find(Boolean)
    if (found) out.set(id, found)
  }
  return out
}

/** `sessionId`, then each session up its start chain. */
function startChain(sessionId: string, links: LinkState): string[] {
  const chain = [sessionId]
  let at = originLinkOf(links, sessionId)?.originId ?? null
  while (at && !chain.includes(at) && chain.length < MAX_CHAIN) {
    chain.push(at)
    at = originLinkOf(links, at)?.originId ?? null
  }
  return chain
}

/** `rootId` and every session it was handed off to, directly or further on, oldest first. */
function withHandoffs(rootId: string, links: LinkState): string[] {
  const out = [rootId]
  for (let i = 0; i < out.length && out.length < MAX_CHAIN; i++) {
    for (const { link, childId } of startedLinksOf(links, out[i])) {
      if (link.kind === 'handoff' && childId && !out.includes(childId)) out.push(childId)
    }
  }
  return out
}

/** Lay out the By project view. `allDirs` feeds the projects (every tab); `tabDirs` the loose threads. */
export function buildProjectView(
  allDirs: readonly DirectoryGroup[],
  tabDirs: readonly DirectoryGroup[],
  folders: ProjectFolders,
  links: LinkState
): ProjectView {
  const assigned = projectAssignments(allDirs, folders, links)
  const byFolder = new Map<string, SessionInfo[]>()
  const placed = new Set<string>()
  for (const group of allDirs) {
    for (const info of group.sessions) {
      const folderId = assigned.get(info.sessionId)
      if (!folderId || placed.has(info.sessionId)) continue
      placed.add(info.sessionId)
      const list = byFolder.get(folderId) ?? []
      list.push(info)
      byFolder.set(folderId, list)
    }
  }
  const groups = folders.folders.map((folder): ProjectGroup => {
    const sessions = [...(byFolder.get(folder.id) ?? [])].sort(
      (a, b) => b.lastActivityAt - a.lastActivityAt
    )
    return { folder, sessions, lastActivityAt: sessions[0]?.lastActivityAt ?? 0 }
  })
  const newestFirst = (a: ProjectGroup, b: ProjectGroup): number =>
    b.lastActivityAt - a.lastActivityAt
  const loose = tabDirs
    .filter((group) => !folders.assignments[group.projectKey || group.cwd])
    .flatMap((group) => {
      const sessions = group.sessions.filter((info) => !assigned.has(info.sessionId))
      // A repo whose threads all went to projects has nothing left to show; one that never
      // had any (a pinned empty repo) still shows.
      return sessions.length > 0 || group.sessions.length === 0 ? [{ ...group, sessions }] : []
    })
  return {
    active: groups.filter((g) => !g.folder.done).sort(newestFirst),
    done: groups.filter((g) => g.folder.done).sort(newestFirst),
    loose
  }
}

/**
 * The thread `sessionId` is listed under: the latest thread in `ids` that the top of its
 * start chain was handed off to (a hand-off chain is one coordinator, shown as its newest
 * link even when the older ones are not listed), else the topmost session up its start
 * chain that is in `ids`. Null when that is `sessionId` itself or nothing in `ids` qualifies.
 */
export function coordinatorOf(
  sessionId: string,
  ids: ReadonlySet<string>,
  links: LinkState
): string | null {
  let top: string | null = null
  let root = sessionId
  const seen = new Set([sessionId])
  let at = originLinkOf(links, sessionId)?.originId ?? null
  while (at && !seen.has(at) && seen.size < MAX_CHAIN) {
    seen.add(at)
    root = at
    if (ids.has(at)) top = at
    at = originLinkOf(links, at)?.originId ?? null
  }
  const head = latestHandoff(root, ids, links) ?? top
  return head === sessionId ? null : head
}

/**
 * The newest thread in `ids` reached from `rootId` through hand-offs only (`rootId` itself
 * counts), or null when none of them is listed.
 */
function latestHandoff(rootId: string, ids: ReadonlySet<string>, links: LinkState): string | null {
  let latest: string | null = ids.has(rootId) ? rootId : null
  const seen = new Set([rootId])
  let level = [rootId]
  while (level.length > 0 && seen.size < MAX_CHAIN) {
    const next: string[] = []
    for (const id of level) {
      for (const { link, childId } of startedLinksOf(links, id)) {
        if (link.kind !== 'handoff' || !childId || seen.has(childId)) continue
        seen.add(childId)
        next.push(childId)
        if (ids.has(childId)) latest = childId
      }
    }
    level = next
  }
  return latest
}

/**
 * A project's threads laid out under their coordinators: a thread started (directly or
 * further down) by another thread in the list sits one level under the topmost such
 * thread, newest first. A coordinator carries the count and starts folded; `open` holds
 * the ones the user unfolded. Threads nothing in the list started keep the order given.
 */
export function nestUnderCoordinators<T extends { sessionId: string; lastActivityAt: number }>(
  sessions: readonly T[],
  links: LinkState,
  open: ReadonlySet<string>
): GroupedRow<T>[] {
  const ids = new Set(sessions.map((s) => s.sessionId))
  const members = new Map<string, T[]>()
  const nested = new Set<string>()
  for (const s of sessions) {
    const head = coordinatorOf(s.sessionId, ids, links)
    if (!head) continue
    members.set(head, [...(members.get(head) ?? []), s])
    nested.add(s.sessionId)
  }
  const out: GroupedRow<T>[] = []
  for (const s of sessions) {
    if (nested.has(s.sessionId)) continue
    const kids = [...(members.get(s.sessionId) ?? [])].sort(
      (a, b) => b.lastActivityAt - a.lastActivityAt
    )
    const collapsed = kids.length > 0 && !open.has(s.sessionId)
    out.push({ info: s, depth: 0, memberCount: kids.length, collapsed })
    if (collapsed) continue
    for (const kid of kids) out.push({ info: kid, depth: 1, memberCount: 0, collapsed: false })
  }
  return out
}

/** Does any of these threads run outside the chat folder? Such a project lists in the Code tab. */
export function hasCodeThread(
  sessions: readonly SessionInfo[],
  isChatCwd: (cwd: string) => boolean
): boolean {
  return sessions.some((s) => !isChatCwd(s.cwd))
}
