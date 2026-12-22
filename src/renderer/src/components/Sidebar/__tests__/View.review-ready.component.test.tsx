import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import type { DirectoryGroup, SessionInfo } from '../../../../../shared/types'

vi.mock('../SettingsPanel', () => ({ SettingsPanel: () => null }))
// The open-PR register is set by hand below; the watchers would reset it from `gh`.
vi.mock('../ReviewReadyWatcher', () => ({ ReviewReadyWatcher: () => null }))

import { SidebarView, type SidebarViewProps } from '../View'
import { fileSessionInFolderNamed, resetProjectFoldersForTests } from '../../../lib/project-folders'
import { useOpenPrSessions } from '../../../lib/review-ready'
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

function renderView(): void {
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
    augmentedDirs: [repoA, repoB],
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
  for (const id of ['a-busy', 'a-late', 'b-new', 'b-early']) {
    fileSessionInFolderNamed(id, '🩹 Paper cuts', 'code')
  }
})

afterEach(cleanup)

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
