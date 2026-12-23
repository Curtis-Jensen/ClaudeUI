import { describe, it, expect } from 'vitest'
import type { SessionLinkInfo } from '../../../../shared/session-links'
import type { DirectoryGroup, SessionInfo } from '../../../../shared/types'
import type { ProjectFolder, ProjectFolders } from '../project-folders'
import {
  autoProjectRoots,
  buildProjectView,
  coordinatorOf,
  nestUnderCoordinators,
  projectAssignments
} from '../project-view'

const link = (originRef: string): SessionLinkInfo => ({
  originRef,
  kind: 'started',
  state: 'live',
  createdBy: 'agent',
  grouped: false,
  createdAt: 1
})

/** ids → refs `r-<id>`; links given as started id → origin id. */
function links(
  started: Record<string, string>,
  ids: string[]
): { sessionLinks: Record<string, SessionLinkInfo>; sessionRefs: Record<string, string> } {
  const sessionRefs: Record<string, string> = {}
  for (const id of ids) sessionRefs[id] = `r-${id}`
  const sessionLinks: Record<string, SessionLinkInfo> = {}
  for (const [child, origin] of Object.entries(started)) {
    sessionLinks[`r-${child}`] = link(`r-${origin}`)
  }
  return { sessionLinks, sessionRefs }
}

const thread = (sessionId: string, repo: string, lastActivityAt = 1): SessionInfo => ({
  sessionId,
  cwd: `/code/${repo}`,
  projectKey: `-code-${repo}`,
  title: `Thread ${sessionId}`,
  timestamp: 0,
  lastActivityAt
})

const repo = (name: string, sessions: SessionInfo[]): DirectoryGroup => ({
  cwd: `/code/${name}`,
  projectKey: `-code-${name}`,
  folderName: name,
  sessions
})

const folder = (id: string, over: Partial<ProjectFolder> = {}): ProjectFolder => ({
  id,
  name: id,
  open: true,
  mode: 'code',
  ...over
})

const folders = (over: Partial<ProjectFolders>): ProjectFolders => ({
  folders: [],
  assignments: {},
  sessionAssignments: {},
  ...over
})

// A coordinator in the chat folder that started one thread in each of two repos.
const coordinator = thread('coord', 'chat', 5)
const front = thread('front', 'frontend', 9)
const api = thread('api', 'api', 3)
const lonely = thread('lonely', 'api', 7)
const dirs = [repo('chat', [coordinator]), repo('frontend', [front]), repo('api', [api, lonely])]
const family = links({ front: 'coord', api: 'front' }, ['coord', 'front', 'api', 'lonely'])

describe('projectAssignments', () => {
  it('a thread joins the project of the nearest session up its start chain', () => {
    const state = folders({ folders: [folder('ms')], sessionAssignments: { coord: 'ms' } })
    const out = projectAssignments(dirs, state, family)
    expect(Object.fromEntries(out)).toEqual({ coord: 'ms', front: 'ms', api: 'ms' })
  })

  it('its own filing wins over its starter’s, and a filed repo files every thread in it', () => {
    const state = folders({
      folders: [folder('ms'), folder('other'), folder('apis')],
      sessionAssignments: { coord: 'ms', front: 'other' },
      assignments: { '-code-api': 'apis' }
    })
    const out = projectAssignments(dirs, state, family)
    expect(Object.fromEntries(out)).toEqual({
      coord: 'ms',
      front: 'other',
      api: 'apis',
      lonely: 'apis'
    })
  })

  it('ignores filings to a folder that no longer exists, and ends a cycle in the links', () => {
    const cycle = links({ a: 'b', b: 'a' }, ['a', 'b'])
    const state = folders({ sessionAssignments: { a: 'gone' } })
    const out = projectAssignments([repo('x', [thread('a', 'x'), thread('b', 'x')])], state, cycle)
    expect(out.size).toBe(0)
  })
})

describe('buildProjectView', () => {
  it('lists projects across repos and tabs, newest first, done ones apart, the rest by repo', () => {
    const state = folders({
      folders: [folder('ms'), folder('old', { done: true }), folder('empty')],
      sessionAssignments: { coord: 'ms' }
    })
    // The loose list is this tab only: the chat repo is in the other tab.
    const view = buildProjectView(dirs, dirs.slice(1), state, family)
    expect(view.active.map((p) => [p.folder.id, p.sessions.map((s) => s.sessionId)])).toEqual([
      ['ms', ['front', 'coord', 'api']],
      ['empty', []]
    ])
    expect(view.done.map((p) => p.folder.id)).toEqual(['old'])
    expect(view.loose.map((g) => [g.folderName, g.sessions.map((s) => s.sessionId)])).toEqual([
      ['api', ['lonely']]
    ])
  })

  it('keeps a repo that never had threads, drops one whose threads all went to projects', () => {
    const state = folders({ folders: [folder('ms')], sessionAssignments: { coord: 'ms' } })
    const view = buildProjectView(dirs, [...dirs, repo('pinned-empty', [])], state, family)
    expect(view.loose.map((g) => g.folderName)).toEqual(['api', 'pinned-empty'])
  })
})

describe('autoProjectRoots', () => {
  it('names a recent coordinator in no project, and leaves threads that started nothing alone', () => {
    const roots = autoProjectRoots(dirs, folders({}), family, 0)
    expect(roots).toEqual([
      { sessionId: 'coord', title: 'Thread coord', cwd: '/code/chat', joinFolderId: null }
    ])
  })

  it('skips a family with no activity since the window opened', () => {
    expect(autoProjectRoots(dirs, folders({}), family, 10)).toEqual([])
  })

  it('joins the one project its threads were already filed in', () => {
    const state = folders({
      folders: [folder('bucket')],
      sessionAssignments: { front: 'bucket', api: 'bucket' }
    })
    expect(autoProjectRoots(dirs, state, family, 0)).toEqual([
      { sessionId: 'coord', title: 'Thread coord', cwd: '/code/chat', joinFolderId: 'bucket' }
    ])
  })

  it('a coordinator already in a project is not offered again', () => {
    const state = folders({ folders: [folder('ms')], sessionAssignments: { coord: 'ms' } })
    expect(autoProjectRoots(dirs, state, family, 0)).toEqual([])
  })
})

describe('coordinatorOf', () => {
  it('is the topmost starter in the list, skipping starters that are not in it', () => {
    const ids = new Set(['coord', 'front', 'api'])
    expect(coordinatorOf('api', ids, family)).toBe('coord')
    expect(coordinatorOf('api', new Set(['api', 'front']), family)).toBe('front')
    expect(coordinatorOf('api', new Set(['api', 'coord']), family)).toBe('coord')
    expect(coordinatorOf('coord', ids, family)).toBeNull()
    expect(coordinatorOf('lonely', ids, family)).toBeNull()
  })

  it('a coordinator handed off stands as its newest listed link, the older ones folded under it', () => {
    // master started api and web, then handed off to master2, which handed off to master3.
    const chain = links({ api: 'master', web: 'master' }, [
      'master',
      'master2',
      'master3',
      'api',
      'web'
    ])
    chain.sessionLinks['r-master2'] = { ...link('r-master'), kind: 'handoff' }
    chain.sessionLinks['r-master3'] = { ...link('r-master2'), kind: 'handoff' }
    // The original is not listed (archived): its threads still find the coordinator.
    const listed = new Set(['master2', 'master3', 'api', 'web'])
    expect(coordinatorOf('api', listed, chain)).toBe('master3')
    expect(coordinatorOf('master2', listed, chain)).toBe('master3')
    expect(coordinatorOf('master3', listed, chain)).toBeNull()
    expect(coordinatorOf('api', new Set(['master', 'api']), chain)).toBe('master')
  })
})

describe('nestUnderCoordinators', () => {
  const list = [front, coordinator, api, lonely]
  const shape = (open: ReadonlySet<string>): [string, number, number, boolean][] =>
    nestUnderCoordinators(list, family, open).map((r) => [
      r.info.sessionId,
      r.depth,
      r.memberCount,
      r.collapsed
    ])

  it('folds every thread a coordinator started under it, however far down', () => {
    expect(shape(new Set())).toEqual([
      ['coord', 0, 2, true],
      ['lonely', 0, 0, false]
    ])
  })

  it('an opened coordinator lists its threads one level in, newest first', () => {
    expect(shape(new Set(['coord']))).toEqual([
      ['coord', 0, 2, false],
      ['front', 1, 0, false],
      ['api', 1, 0, false],
      ['lonely', 0, 0, false]
    ])
  })
})
