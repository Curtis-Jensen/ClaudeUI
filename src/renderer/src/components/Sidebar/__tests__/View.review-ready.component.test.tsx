import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { DirectoryGroup, SessionInfo } from '../../../../../shared/types'

vi.mock('../SettingsPanel', () => ({ SettingsPanel: () => null }))
// The open-PR register is set by hand below; the watchers would reset it from `gh`.
vi.mock('../ReviewReadyWatcher', () => ({ ReviewReadyWatcher: () => null }))

import { SidebarView, type SidebarViewProps } from '../View'
import {
  fileSessionInFolderNamed,
  resetProjectFoldersForTests,
  setProjectFolderDone
} from '../../../lib/project-folders'
import { useOpenPrSessions } from '../../../lib/review-ready'
import { setSidebarGrouping } from '../../../lib/sidebar-grouping'
import { EMPTY_SESSION_STATE, useSessionStore } from '../../../stores/session-store'

const thread = (sessionId: string, cwd: string, lastActivityAt: number): SessionInfo => ({
  sessionId,
  cwd,
  projectKey: cwd,
  title: sessionId,
  timestamp: lastActivityAt,
  lastActivityAt
})

const repoA: DirectoryGroup = {
  cwd: '/repos/a',
  projectKey: '-repos-a',
  folderName: 'a',
  // Newest first, as the listing gives them.
  sessions: [thread('a-busy', '/repos/a', 300), thread('a-late', '/repos/a', 200)]
}
const repoB: DirectoryGroup = {
  cwd: '/repos/b',
  projectKey: '-repos-b',
  folderName: 'b',
  sessions: [thread('b-new', '/repos/b', 250), thread('b-early', '/repos/b', 100)]
}

function renderView(dirs: DirectoryGroup[] = [repoA, repoB]): void {
  const noop = (): void => {}
  const props = {
    platform: 'darwin',
    uiFontScale: 1,
    activeSessionId: null,
    activeView: { type: 'chat' },
    appMode: 'code',
    pluginViews: [],
    automationBadge: 0,
    pinnedSessionIds: [],
    pinnedSessions: [],
    watchingSessions: [],
    recentSessions: [],
    augmentedDirs: dirs,
    hiddenSessionSet: new Set(),
    hiddenProjectSet: new Set(),
    hasHiddenProjects: false,
    revealedHidden: new Set(),
    showHiddenProjects: false,
    expandedDirs: new Set([repoA.projectKey, repoB.projectKey]),
    renamingKey: null,
    worktreesModalCwd: null,
    deleteTarget: null,
    deletePlan: null,
    cleanupWorktree: null,
    onNewSession: noop,
    onNewSessionDblClick: noop,
    onSetActiveView: noop,
    onToggleRevealHidden: noop,
    onToggleShowHiddenProjects: noop,
    onSetRenamingKey: noop,
    onClickSession: noop,
    onToggleWatch: noop,
    onPin: noop,
    onUnpin: noop,
    onReorderPinned: noop,
    onFinishRename: noop,
    onAutoRename: noop,
    onRemoveRecent: noop,
    onDirClick: noop,
    onDirDoubleClick: noop,
    onSessionDoubleClick: noop,
    onViewWorktrees: noop,
    onCloseWorktreesModal: noop,
    onHideSession: noop,
    onUnhideSession: noop,
    onDeleteSession: noop,
    onHideProject: noop,
    onUnhideProject: noop,
    onDeleteProject: noop,
    onConfirmDelete: async () => {},
    onCancelDelete: noop,
    onWorktreeCleanupKeep: noop,
    onWorktreeCleanupRemove: noop,
    onWorktreeCleanupCancel: noop
  } as unknown as SidebarViewProps
  render(<SidebarView {...props} />)
}

const folderRows = (): string[] =>
  within(screen.getByTestId('ProjectFolder'))
    .getAllByTestId('SessionItem')
    .map((row) => row.getAttribute('data-id') ?? '')

beforeEach(() => {
  localStorage.clear()
  resetProjectFoldersForTests()
  useOpenPrSessions.setState({ ids: {} })
  setSidebarGrouping('repo')
  for (const id of ['a-busy', 'a-late', 'b-new', 'b-early']) {
    fileSessionInFolderNamed(id, '🩹 Paper cuts', 'code')
  }
})

afterEach(cleanup)

describe('a project lists review-ready threads first (By project view)', () => {
  beforeEach(() => setSidebarGrouping('project'))

  it('is one list across repos, newest first, while nothing is ready', () => {
    renderView()
    expect(folderRows()).toEqual(['a-busy', 'b-new', 'a-late', 'b-early'])
  })

  it('ready threads come first, earliest finished first, whatever repo they are in', () => {
    useOpenPrSessions.setState({ ids: { 'a-late': true, 'b-early': true } })
    renderView()
    expect(folderRows()).toEqual(['b-early', 'a-late', 'a-busy', 'b-new'])
  })

  it('tags each row with its repo, and the heading toggle switches back to repos', () => {
    renderView()
    const tags = within(screen.getByTestId('ProjectFolder'))
      .getAllByTestId('SessionItem.repoTag')
      .map((t) => t.textContent)
    expect(tags).toEqual(['a', 'b', 'a', 'b'])
    expect(screen.getByTestId('Sidebar.listHeading').textContent).toBe('Projects')
    fireEvent.click(screen.getByTestId('Sidebar.groupingToggle'))
    expect(screen.getByTestId('Sidebar.listHeading').textContent).toBe('Repos')
    expect(screen.queryAllByTestId('SessionItem.repoTag')).toEqual([])
  })

  it('a done project folds into the Done list at the bottom', () => {
    const [{ id }] = JSON.parse(localStorage.getItem('sidebar.projectFolders')!).folders
    setProjectFolderDone(id, true)
    renderView()
    expect(screen.queryByTestId('ProjectFolder')).toBeNull()
    fireEvent.click(screen.getByTestId('Sidebar.doneToggle'))
    expect(screen.getByTestId('Sidebar.doneToggle').textContent).toContain('Done (1)')
    expect(screen.getByTestId('ProjectFolder').getAttribute('data-id')).toBe(id)
  })

  it('a thread that started others becomes a project named after it', () => {
    localStorage.clear()
    resetProjectFoldersForTests()
    useSessionStore.setState({
      sessionRefs: { 'a-busy': 's-aaaaaa', 'b-new': 's-bbbbbb' },
      sessionLinks: {
        's-bbbbbb': {
          originRef: 's-aaaaaa',
          kind: 'started',
          state: 'live',
          createdBy: 'agent',
          grouped: false,
          createdAt: 1
        }
      }
    })
    // Only recent families become projects on their own.
    const now = Date.now()
    const fresh = (group: DirectoryGroup): DirectoryGroup => ({
      ...group,
      sessions: group.sessions.map((s) => ({ ...s, lastActivityAt: now - 1000 + s.lastActivityAt }))
    })
    try {
      renderView([fresh(repoA), fresh(repoB)])
      const project = screen.getByTestId('ProjectFolder')
      expect(project.textContent).toContain('a-busy')
      expect(
        within(project)
          .getAllByTestId('SessionItem')
          .map((row) => row.getAttribute('data-id'))
      ).toEqual(['a-busy', 'b-new'])
      // The rest stay in their repos.
      expect(screen.getByTestId('Sidebar.otherThreads')).toBeTruthy()
    } finally {
      useSessionStore.setState({ sessionRefs: {}, sessionLinks: {} })
    }
  })
})

describe('a folder lists review-ready threads first', () => {
  it('keeps the listing order while nothing is ready', () => {
    renderView()
    expect(folderRows()).toEqual(['a-busy', 'a-late', 'b-new', 'b-early'])
  })

  it('threads with an open PR that are not working come first, earliest finished first', () => {
    useOpenPrSessions.setState({ ids: { 'a-late': true, 'b-early': true } })
    renderView()
    // b-early finished (100) before a-late (200): repo b's group moves up, and each
    // group lists its ready thread first.
    expect(folderRows()).toEqual(['b-early', 'b-new', 'a-late', 'a-busy'])
  })

  it('a thread with an open PR that is still working is not ready', () => {
    useSessionStore.setState((s) => ({
      sessions: {
        ...s.sessions,
        'a-busy': {
          ...EMPTY_SESSION_STATE,
          cwd: '/repos/a',
          sdkActive: true,
          status: { ...EMPTY_SESSION_STATE.status, state: 'running' }
        }
      }
    }))
    useOpenPrSessions.setState({ ids: { 'a-busy': true, 'b-early': true } })
    try {
      renderView()
      expect(folderRows()).toEqual(['b-early', 'b-new', 'a-busy', 'a-late'])
    } finally {
      useSessionStore.setState((s) => {
        const { 'a-busy': _gone, ...rest } = s.sessions
        return { sessions: rest }
      })
    }
  })
})
