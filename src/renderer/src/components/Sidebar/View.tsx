import type {
  DirectoryGroup,
  PluginViewWithOwner,
  SessionInfo,
  WorktreeInfo,
  ActiveView
} from '../../../../shared/types'
import type { CodexDeletePlan } from '../../../../shared/codex-types'
import type { ClaudeProjectDeletePlan } from '../../../../shared/claude-project-delete'
import { WorktreesModal } from '../WorktreesModal'
import { WorktreeCleanupModal } from '../WorktreeCleanupModal'
import { NavItem, SafeSvgIcon } from './NavItem'
import { DirectoryItem } from './DirectoryItem'
import { NewFolderButton, ProjectFolderRow } from './ProjectFolderRow'
import { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  PROJECT_DRAG_TYPE,
  SESSION_DRAG_TYPE,
  fileSessionInFolderNamed,
  moveProjectToFolder,
  moveSessionToFolder,
  useProjectFolders
} from '../../lib/project-folders'
import { folderModeFor } from '../../lib/folder-filing'
import {
  autoProjectRoots,
  buildProjectView,
  hasCodeThread,
  type ProjectGroup
} from '../../lib/project-view'
import { setSidebarGrouping, useSidebarGrouping } from '../../lib/sidebar-grouping'
import { useSessionStore } from '../../stores/session-store'
import { orderFolderGroups, orderReadyFirst, useReviewReadyIds } from '../../lib/review-ready'
import { ReviewReadyWatcher } from './ReviewReadyWatcher'
import { usePinnedProjects } from '../../lib/pinned-projects'
import { useContextMenu } from '../../hooks/useContextMenu'
import { useProfile } from '../../lib/profile'
import { isInsideOrEqual } from '../../../../shared/profile'
import { SessionItem } from './SessionItem'
import { PinnedSessionList } from './PinnedSessionList'
import { SettingsPanel } from './SettingsPanel'
import { DevServerCard } from './DevServerCard'
import { VideoEditCard } from './VideoEditCard'
import { LinkInboxWatcher } from './LinkInboxWatcher'
import { DeleteConfirmModal } from './DeleteConfirmModal'
import { ModeToggle } from './ModeToggle'

export type DeleteTarget =
  | {
      kind: 'session'
      sessionId: string
      projectKey: string
      title: string
      engineId?: import('../../../../shared/types').EngineId
    }
  | {
      kind: 'project'
      projectKey: string
      folderName: string
      sessionCount: number
      /** Which Claude files the delete removes — the rule main runs, computed
       *  from the same listing, so the dialog can name them. */
      claudeFiles: ClaudeProjectDeletePlan
    }

export interface SidebarViewProps {
  style?: React.CSSProperties
  platform: string
  uiFontScale: number
  activeSessionId: string | null
  activeView: ActiveView
  pluginViews: PluginViewWithOwner[]
  automationBadge: number
  pinnedSessionIds: string[]
  pinnedSessions: SessionInfo[]
  watchingSessions: SessionInfo[]
  augmentedDirs: DirectoryGroup[]
  /** Both tabs' repos, for the By project view (a project's threads can sit in either); defaults to `augmentedDirs`. */
  allTabDirs?: DirectoryGroup[]
  hiddenSessionSet: Set<string>
  hiddenProjectSet: Set<string>
  /** Some project is hidden whole: the Projects header menu offers to list them. */
  hasHiddenProjects: boolean
  /** Projects whose hidden chats are listed (chosen from each project's right-click menu). */
  revealedHidden: ReadonlySet<string>
  /** Whole hidden projects are listed too. */
  showHiddenProjects: boolean
  /** The Claude desktop app has archived chats: the toggle for listing them is offered. */
  hasAnyArchived?: boolean
  showArchived?: boolean
  onShowArchivedToggle?: () => void
  /** Bulk select: pick many chats with checkboxes, then hide (or unhide) them in one go. */
  selecting?: boolean
  selectedIds?: ReadonlySet<string>
  /** How many of the selected chats are already hidden. */
  selectedHiddenCount?: number
  onToggleSelecting?: () => void
  onToggleSelected?: (sessionId: string) => void
  onToggleSelectedMany?: (sessionIds: string[]) => void
  onSelectAll?: () => void
  onSelectArchived?: () => void
  onClearSelection?: () => void
  onHideSelected?: () => void
  onUnhideSelected?: () => void
  expandedDirs: ReadonlySet<string>
  renamingKey: string | null
  worktreesModalCwd: string | null
  deleteTarget: DeleteTarget | null
  /** The Codex subtree the pending delete would remove; null for every other engine. */
  deletePlan: CodexDeletePlan | null
  cleanupWorktree: { sessionId: string; worktreeInfo: WorktreeInfo } | null
  onToggleCollapse?: () => void
  onNewSession: () => void
  /** The Chat / Code toggle's state; undefined hides the toggle (kid profile, folder unknown). */
  appMode?: 'chat' | 'code'
  onSetAppMode?: (m: 'chat' | 'code') => void
  /** The active profile's name; with `onSwitchProfile`, shows the profile switch. */
  profileLabel?: string
  onSwitchProfile?: () => void
  onNewSessionDblClick: () => void
  onSetActiveView: (v: ActiveView) => void
  onToggleRevealHidden: (projectKey: string) => void
  onToggleShowHiddenProjects: () => void
  onSetRenamingKey: (key: string | null) => void
  onClickSession: (info: SessionInfo) => void
  onToggleWatch: (info: SessionInfo) => void
  onPin: (sessionId: string) => void
  onUnpin: (sessionId: string) => void
  onReorderPinned: (ids: string[]) => void
  onFinishRename: (sessionId: string, title: string) => void
  onAutoRename: (sessionId: string) => void
  onDirClick: (key: string) => void
  onDirDoubleClick: (group: DirectoryGroup) => void
  onSessionDoubleClick: (info: SessionInfo) => void
  onViewWorktrees: (cwd: string) => void
  onCloseWorktreesModal: () => void
  onHideSession: (info: SessionInfo) => void
  onUnhideSession: (info: SessionInfo) => void
  onDeleteSession: (info: SessionInfo) => void
  onHideProject: (key: string) => void
  onUnhideProject: (key: string) => void
  onDeleteProject: (group: DirectoryGroup) => void
  onConfirmDelete: () => Promise<void>
  onCancelDelete: () => void
  onWorktreeCleanupKeep: () => void
  onWorktreeCleanupRemove: () => void
  onWorktreeCleanupCancel: () => void
}

const NO_SELECTION: ReadonlySet<string> = new Set()

/** How recent a coordinator's family must be to become a project on its own. */
const AUTO_PROJECT_WINDOW_MS = 14 * 24 * 60 * 60 * 1000

export function SidebarView(props: SidebarViewProps): React.JSX.Element {
  const {
    style,
    platform,
    uiFontScale,
    activeSessionId,
    activeView,
    pluginViews,
    pinnedSessionIds,
    pinnedSessions,
    watchingSessions,
    augmentedDirs,
    allTabDirs = augmentedDirs,
    hiddenSessionSet,
    hiddenProjectSet,
    hasHiddenProjects,
    revealedHidden,
    showHiddenProjects,
    hasAnyArchived = false,
    selecting = false,
    selectedIds = NO_SELECTION,
    selectedHiddenCount = 0,
    onToggleSelecting,
    onToggleSelected,
    onToggleSelectedMany,
    onSelectAll,
    onSelectArchived,
    onClearSelection,
    onHideSelected,
    onUnhideSelected,
    expandedDirs,
    renamingKey,
    worktreesModalCwd,
    deleteTarget,
    deletePlan,
    cleanupWorktree,
    onToggleCollapse,
    onNewSession,
    appMode,
    onSetAppMode,
    onNewSessionDblClick,
    onSetActiveView,
    onToggleRevealHidden,
    onToggleShowHiddenProjects,
    onSetRenamingKey,
    onClickSession,
    onToggleWatch,
    onUnpin,
    onReorderPinned,
    onFinishRename,
    onAutoRename,
    onDirClick,
    onDirDoubleClick,
    onSessionDoubleClick,
    onViewWorktrees,
    onCloseWorktreesModal,
    onHideSession,
    onUnhideSession,
    onDeleteSession,
    onHideProject,
    onUnhideProject,
    onDeleteProject,
    onConfirmDelete,
    onCancelDelete,
    onWorktreeCleanupKeep,
    onWorktreeCleanupRemove,
    onWorktreeCleanupCancel
  } = props
  const projectFolders = useProjectFolders()
  // Threads with an open PR that are done working: listed first inside their folder.
  const reviewReady = useReviewReadyIds()
  const pinnedProjects = usePinnedProjects()
  const chatDir = useProfile((s) => s.chatDir)
  const headerMenu = useContextMenu()
  // By project: threads listed under the work they belong to, across repos and both tabs.
  // The kid profile (no tab, no folders) keeps the plain repo list.
  const grouping = useSidebarGrouping()
  const byProject = grouping === 'project' && !!appMode
  const links = useSessionStore(
    useShallow((s) => ({ sessionLinks: s.sessionLinks, sessionRefs: s.sessionRefs }))
  )
  const [doneOpen, setDoneOpen] = useState(false)
  // A thread that starts other threads becomes a project, named after it, so a coordinator's
  // work gathers in one place without filing anything by hand. Only families active in the
  // last two weeks: older work stays in the repo list. Runs until every such family is filed.
  useEffect(() => {
    if (!byProject) return
    const since = Date.now() - AUTO_PROJECT_WINDOW_MS
    for (const root of autoProjectRoots(allTabDirs, projectFolders, links, since)) {
      if (root.joinFolderId) moveSessionToFolder(root.sessionId, root.joinFolderId)
      else
        fileSessionInFolderNamed(
          root.sessionId,
          root.title || 'Project',
          folderModeFor(root.cwd, chatDir)
        )
    }
  }, [byProject, allTabDirs, projectFolders, links, chatDir])
  // Pinned or revealed repos, and the toggle for showing hidden ones, apply in both views.
  const isVisibleGroup = (group: DirectoryGroup): boolean => {
    const key = group.projectKey || group.cwd
    const kept = showHiddenProjects || pinnedProjects.has(key) || revealedHidden.has(key)
    // A folder whose chats are all hidden has nothing to show, so it goes too.
    return (
      kept ||
      (!hiddenProjectSet.has(group.projectKey) &&
        group.sessions.some((s) => !hiddenSessionSet.has(s.sessionId)))
    )
  }
  const projectView = useMemo(
    () =>
      byProject
        ? buildProjectView(
            allTabDirs.filter(isVisibleGroup),
            augmentedDirs.filter(isVisibleGroup),
            projectFolders,
            links
          )
        : null,
    // isVisibleGroup reads only the props and stores listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      byProject,
      allTabDirs,
      augmentedDirs,
      projectFolders,
      links,
      showHiddenProjects,
      pinnedProjects,
      revealedHidden,
      hiddenProjectSet,
      hiddenSessionSet
    ]
  )
  // A project with a thread outside the chat folder is code work: it lists in the Code tab
  // with every thread it has, its coordinator in the chat folder too. Chat-only projects
  // stay in the Chat tab as the folders they always were.
  const codeProjects = useMemo(() => {
    const ids = new Set<string>()
    const threads = new Set<string>()
    if (!projectView) return { ids, threads }
    const isChatCwd = (cwd: string): boolean => folderModeFor(cwd, chatDir) === 'chat'
    for (const project of [...projectView.active, ...projectView.done]) {
      const code =
        project.sessions.length > 0
          ? hasCodeThread(project.sessions, isChatCwd)
          : project.folder.mode === 'code'
      if (!code) continue
      ids.add(project.folder.id)
      for (const s of project.sessions) threads.add(s.sessionId)
    }
    return { ids, threads }
  }, [projectView, chatDir])

  return (
    <div
      data-testid="Sidebar"
      style={style}
      className={`app-texture shrink-0 h-full flex flex-col select-none ${platform === 'darwin' ? 'bg-bg-secondary/60' : 'bg-bg-secondary/85'}`}
    >
      {/* Traffic light clearance + collapse toggle */}
      <div className="h-12 shrink-0 [-webkit-app-region:drag] relative">
        <button
          data-testid="Sidebar.collapseToggle"
          onClick={onToggleCollapse}
          style={{
            position: 'absolute',
            left: platform === 'darwin' ? 82 / uiFontScale : 8,
            top: 22 / uiFontScale,
            transform: 'translateY(-50%)'
          }}
          className="[-webkit-app-region:no-drag] w-[26px] h-[26px] flex items-center justify-center rounded-md text-text-muted hover:text-text-primary hover:bg-bg-hover transition-colors cursor-default"
          title="Collapse sidebar"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <path d="M9 3v18" />
            <path d="M16 15l-3-3 3-3" />
          </svg>
        </button>
      </div>

      {appMode && onSetAppMode && (
        <ModeToggle
          appMode={appMode}
          onSetAppMode={onSetAppMode}
          activeSessionId={activeSessionId}
        />
      )}

      {/* Top nav */}
      <nav style={{ margin: '0 8px' }} className="flex flex-col gap-px">
        <NavItem
          label="New session"
          onClick={onNewSession}
          onDoubleClick={onNewSessionDblClick}
          icon={
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            >
              <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
              <path d="M18.5 2.5a2.12 2.12 0 013 3L12 15l-4 1 1-4z" />
            </svg>
          }
        />
        {pluginViews.map((view) => (
          <NavItem
            key={`plugin:${view.pluginId}:${view.id}`}
            label={view.label}
            active={activeView.type === 'plugin' && activeView.pluginId === view.pluginId}
            onClick={() => {
              if (activeView.type === 'plugin' && activeView.pluginId === view.pluginId) {
                onSetActiveView({ type: 'chat' })
              } else {
                onSetActiveView({ type: 'plugin', pluginId: view.pluginId })
              }
            }}
            icon={
              view.icon ? (
                <SafeSvgIcon svg={view.icon} />
              ) : (
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 2L2 7l10 5 10-5-10-5z" />
                  <path d="M2 17l10 5 10-5" />
                  <path d="M2 12l10 5 10-5" />
                </svg>
              )
            }
          />
        ))}
      </nav>

      {/* Scrollable sidebar content */}
      <div className="flex-1 overflow-y-auto min-h-0">
        {/* Pinned sessions */}
        {pinnedSessions.length > 0 && (
          <div style={{ margin: '20px 8px 0' }}>
            <div style={{ paddingLeft: 5, marginBottom: 3 }}>
              <span className="text-[10px] font-semibold text-text-muted uppercase tracking-[0.08em]">
                Pinned
              </span>
            </div>
            <PinnedSessionList
              pinnedSessions={pinnedSessions}
              activeSessionId={activeSessionId}
              onClickSession={onClickSession}
              onToggleWatch={onToggleWatch}
              onUnpin={onUnpin}
              onReorder={onReorderPinned}
              renamingKey={renamingKey}
              renamePrefix="pinned"
              onStartRename={(key) => onSetRenamingKey(key)}
              onFinishRename={onFinishRename}
              onAutoRename={onAutoRename}
              onCancelRename={() => onSetRenamingKey(null)}
              hiddenSessionIds={hiddenSessionSet}
              onHideSession={onHideSession}
              onUnhideSession={onUnhideSession}
              onDeleteSession={onDeleteSession}
              selecting={selecting}
              selectedIds={selectedIds}
              onToggleSelected={onToggleSelected}
            />
          </div>
        )}

        {/* Watching sessions */}
        {watchingSessions.length > 0 && (
          <div style={{ margin: '20px 8px 0' }}>
            <div style={{ paddingLeft: 5, marginBottom: 3 }}>
              <span className="text-[10px] font-semibold text-text-muted uppercase tracking-[0.08em]">
                Watching
              </span>
            </div>
            <nav className="flex flex-col gap-px">
              {watchingSessions.map((info) => {
                const sessionHidden = hiddenSessionSet.has(info.sessionId)
                return (
                  <SessionItem
                    key={info.sessionId}
                    info={info}
                    active={info.sessionId === activeSessionId}
                    onClick={() => onClickSession(info)}
                    onToggleWatch={() => onToggleWatch(info)}
                    isRenaming={renamingKey === `watching:${info.sessionId}`}
                    onStartRename={() => onSetRenamingKey(`watching:${info.sessionId}`)}
                    onFinishRename={(title) => onFinishRename(info.sessionId, title)}
                    onAutoRename={() => onAutoRename(info.sessionId)}
                    onCancelRename={() => onSetRenamingKey(null)}
                    hidden={sessionHidden}
                    onHide={!sessionHidden ? () => onHideSession(info) : undefined}
                    onUnhide={sessionHidden ? () => onUnhideSession(info) : undefined}
                    onDelete={info.projectKey ? () => onDeleteSession(info) : undefined}
                    selecting={selecting}
                    selected={selectedIds.has(info.sessionId)}
                    onToggleSelected={() => onToggleSelected?.(info.sessionId)}
                  />
                )
              })}
            </nav>
          </div>
        )}

        {/* Projects accordion */}
        {augmentedDirs.length > 0 && (
          <div style={{ margin: '20px 8px 0' }}>
            <div
              style={{ paddingLeft: 5, marginBottom: 3 }}
              className="flex items-center justify-between pr-1"
              onContextMenu={hasHiddenProjects ? headerMenu.open : undefined}
            >
              <span
                data-testid="Sidebar.listHeading"
                className="text-[10px] font-semibold text-text-muted uppercase tracking-[0.08em]"
              >
                {appMode === 'chat' ? 'Chats' : appMode && !byProject ? 'Repos' : 'Projects'}
              </span>
              {
                <div className="flex items-center gap-2">
                  {/* Projects are code work: the Chat tab lists the same either way. */}
                  {appMode === 'code' && (
                    <button
                      type="button"
                      data-testid="Sidebar.groupingToggle"
                      data-grouping={grouping}
                      onClick={() => setSidebarGrouping(byProject ? 'repo' : 'project')}
                      className="text-[10px] text-text-muted hover:text-text-primary transition-colors cursor-default"
                      title={
                        byProject
                          ? 'List threads by the repo they run in'
                          : 'List threads by the project they belong to'
                      }
                    >
                      {byProject ? 'By repo' : 'By project'}
                    </button>
                  )}
                  {appMode && (
                    <NewFolderButton mode={appMode} asProject={byProject && appMode === 'code'} />
                  )}
                  {hasHiddenProjects && (
                    <button
                      type="button"
                      data-testid="Sidebar.showHiddenToggle"
                      aria-pressed={showHiddenProjects}
                      onClick={onToggleShowHiddenProjects}
                      className="text-[10px] text-text-muted hover:text-text-primary transition-colors cursor-default"
                      title={
                        showHiddenProjects
                          ? 'Put the hidden projects and chats away again'
                          : 'Show every hidden project and chat'
                      }
                    >
                      {showHiddenProjects ? 'Unshow hidden' : 'Hidden'}
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="Sidebar.selectToggle"
                    aria-pressed={selecting}
                    onClick={onToggleSelecting}
                    className="text-[10px] text-text-muted hover:text-text-primary transition-colors cursor-default"
                    title={selecting ? 'Leave select mode' : 'Pick many chats to hide at once'}
                  >
                    {selecting ? 'Done' : 'Select'}
                  </button>
                </div>
              }
            </div>
            {headerMenu.isOpen && (
              <div
                ref={headerMenu.ref}
                role="menu"
                className="fixed z-50 min-w-[160px] py-1 rounded-lg bg-bg-tertiary border border-border shadow-lg"
                style={headerMenu.style}
              >
                <button
                  role="menuitem"
                  data-testid="Sidebar.showHiddenProjects"
                  onClick={() => {
                    headerMenu.close()
                    onToggleShowHiddenProjects()
                  }}
                  className="w-full text-left px-3 py-1.5 text-[12px] text-text-secondary hover:text-text-primary hover:bg-bg-hover transition-colors cursor-default"
                >
                  {showHiddenProjects ? 'Hide hidden projects' : 'Show hidden projects'}
                </button>
              </div>
            )}
            {selecting && (
              <div
                data-testid="Sidebar.bulkBar"
                className="flex flex-wrap items-center gap-x-2 gap-y-1 pr-1 pb-1 text-[10px] text-text-muted"
              >
                <span data-testid="Sidebar.selectedCount" className="text-text-primary">
                  {selectedIds.size} selected
                </span>
                <button
                  type="button"
                  data-testid="Sidebar.selectAll"
                  onClick={onSelectAll}
                  className="hover:text-text-primary transition-colors cursor-default"
                >
                  All
                </button>
                {hasAnyArchived && (
                  <button
                    type="button"
                    data-testid="Sidebar.selectArchived"
                    onClick={onSelectArchived}
                    title="Pick every chat the Claude desktop app has archived"
                    className="hover:text-text-primary transition-colors cursor-default"
                  >
                    Archived
                  </button>
                )}
                <button
                  type="button"
                  data-testid="Sidebar.clearSelection"
                  onClick={onClearSelection}
                  disabled={selectedIds.size === 0}
                  className="hover:text-text-primary transition-colors cursor-default disabled:opacity-40"
                >
                  None
                </button>
                <span className="flex-1" />
                {selectedHiddenCount > 0 && (
                  <button
                    type="button"
                    data-testid="Sidebar.unhideSelected"
                    onClick={onUnhideSelected}
                    className="hover:text-text-primary transition-colors cursor-default"
                  >
                    Unhide {selectedHiddenCount}
                  </button>
                )}
                <button
                  type="button"
                  data-testid="Sidebar.hideSelected"
                  onClick={onHideSelected}
                  disabled={selectedIds.size - selectedHiddenCount === 0}
                  className="rounded px-1.5 py-0.5 bg-bg-hover text-text-primary hover:bg-bg-tertiary transition-colors cursor-default disabled:opacity-40"
                >
                  Hide {selectedIds.size - selectedHiddenCount}
                </button>
              </div>
            )}
            <nav
              className="flex flex-col gap-px"
              // Dropping a thread or project on the plain list takes it back out of its folder.
              onDragOver={(e) => {
                const types = e.dataTransfer.types
                if (
                  appMode &&
                  (types.includes(SESSION_DRAG_TYPE) || types.includes(PROJECT_DRAG_TYPE))
                ) {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                }
              }}
              onDrop={(e) => {
                const projectKey = e.dataTransfer.getData(PROJECT_DRAG_TYPE)
                const id = e.dataTransfer.getData(SESSION_DRAG_TYPE)
                if (!appMode || (!projectKey && !id)) return
                e.preventDefault()
                if (projectKey) moveProjectToFolder(projectKey, null)
                else moveSessionToFolder(id, null)
              }}
            >
              {(() => {
                // A pinned project always stays, even hidden or with every chat hidden.
                // By project: a code project's threads (a coordinator in the chat folder too)
                // list in the Code tab, so the Chat tab leaves them and their folder out.
                const visibleGroups = augmentedDirs.filter(isVisibleGroup).flatMap((group) => {
                  if (codeProjects.threads.size === 0) return [group]
                  const sessions = group.sessions.filter(
                    (info) => !codeProjects.threads.has(info.sessionId)
                  )
                  return sessions.length > 0 || group.sessions.length === 0
                    ? [{ ...group, sessions }]
                    : []
                })
                // Each tab keeps its own folders; with no tab (kid profile) there are none.
                const inChat = appMode === 'chat'
                const tabFolders = appMode
                  ? projectFolders.folders.filter(
                      (folder) => folder.mode === appMode && !codeProjects.ids.has(folder.id)
                    )
                  : []
                const renderGroup = (
                  group: DirectoryGroup,
                  opts?: {
                    flat?: boolean
                    keySuffix?: string
                    repoTags?: boolean
                    byCoordinator?: boolean
                  }
                ): React.JSX.Element => {
                  const projectHidden = !!group.projectKey && hiddenProjectSet.has(group.projectKey)
                  return (
                    <DirectoryItem
                      key={`${group.projectKey || group.cwd}${opts?.keySuffix ?? ''}`}
                      group={group}
                      folders={!!appMode}
                      folderMode={appMode}
                      repoTags={opts?.repoTags}
                      byCoordinator={opts?.byCoordinator}
                      // Chat tab: loose chats list bare; a project folder inside the chat folder keeps its header.
                      flat={
                        opts?.flat ??
                        (appMode === 'chat' &&
                          (!chatDir ||
                            !isInsideOrEqual(chatDir, group.cwd) ||
                            isInsideOrEqual(group.cwd, chatDir)))
                      }
                      expanded={expandedDirs.has(group.projectKey || group.cwd)}
                      activeSessionId={activeSessionId}
                      onClick={() => onDirClick(group.projectKey || group.cwd)}
                      onDoubleClick={() => onDirDoubleClick(group)}
                      onSessionClick={onClickSession}
                      onSessionDoubleClick={(info) => {
                        if (!pinnedSessionIds.includes(info.sessionId)) onSessionDoubleClick(info)
                      }}
                      onToggleWatch={onToggleWatch}
                      onViewWorktrees={() => onViewWorktrees(group.cwd)}
                      renamingKey={renamingKey}
                      renamePrefix={`project:${group.projectKey || group.cwd}`}
                      onStartRename={(key) => onSetRenamingKey(key)}
                      onFinishRename={onFinishRename}
                      onAutoRename={onAutoRename}
                      onCancelRename={() => onSetRenamingKey(null)}
                      hidden={projectHidden}
                      onHide={
                        group.projectKey && !projectHidden
                          ? () => onHideProject(group.projectKey)
                          : undefined
                      }
                      onUnhide={
                        group.projectKey && projectHidden
                          ? () => onUnhideProject(group.projectKey)
                          : undefined
                      }
                      onDelete={group.projectKey ? () => onDeleteProject(group) : undefined}
                      hiddenSessionIds={hiddenSessionSet}
                      showHidden={
                        showHiddenProjects || revealedHidden.has(group.projectKey || group.cwd)
                      }
                      hasHiddenChats={group.sessions.some((s) => hiddenSessionSet.has(s.sessionId))}
                      onToggleShowHidden={() => onToggleRevealHidden(group.projectKey || group.cwd)}
                      selecting={selecting}
                      selectedIds={selectedIds}
                      onToggleSelected={onToggleSelected}
                      onToggleProject={onToggleSelectedMany}
                      onHideSession={onHideSession}
                      onUnhideSession={onUnhideSession}
                      onDeleteSession={onDeleteSession}
                    />
                  )
                }
                if (!appMode) return <>{visibleGroups.map((group) => renderGroup(group))}</>

                if (projectView && appMode === 'code') {
                  // Code tab, By project: the code projects, and each repo with threads in no
                  // project as a project of its own, mixed by recent activity (pinned repos
                  // first). In a project each row carries its repo, and the threads a
                  // coordinator started sit folded under it.
                  const renderProject = (project: ProjectGroup): React.JSX.Element => {
                    // Review-ready threads go on top, as in a folder.
                    const sessions = orderReadyFirst(project.sessions, reviewReady)
                    return (
                      <ProjectFolderRow
                        key={project.folder.id}
                        folder={project.folder}
                        count={project.sessions.length}
                        asProject
                      >
                        {renderGroup(
                          {
                            cwd: project.sessions[0]?.cwd ?? '',
                            projectKey: '',
                            folderName: project.folder.name,
                            sessions
                          },
                          {
                            flat: true,
                            keySuffix: `@${project.folder.id}`,
                            repoTags: true,
                            byCoordinator: true
                          }
                        )}
                        {sessions.map((info) => (
                          <ReviewReadyWatcher key={`ready:${info.sessionId}`} info={info} />
                        ))}
                      </ProjectFolderRow>
                    )
                  }
                  const isCode = (project: ProjectGroup): boolean =>
                    codeProjects.ids.has(project.folder.id)
                  const done = projectView.done.filter(isCode)
                  const newestIn = (group: DirectoryGroup): number =>
                    group.sessions.reduce((max, s) => Math.max(max, s.lastActivityAt), 0)
                  const items = [
                    ...projectView.active.filter(isCode).map((project) => ({
                      key: project.folder.id,
                      pinned: false,
                      at: project.lastActivityAt,
                      node: renderProject(project)
                    })),
                    ...projectView.loose.map((group) => ({
                      key: group.projectKey || group.cwd,
                      pinned: pinnedProjects.has(group.projectKey || group.cwd),
                      at: newestIn(group),
                      node: renderGroup(group)
                    }))
                  ].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at)
                  return (
                    <>
                      {items.map((item) => item.node)}
                      {done.length > 0 && (
                        <>
                          <button
                            type="button"
                            data-testid="Sidebar.doneToggle"
                            aria-expanded={doneOpen}
                            onClick={() => setDoneOpen((v) => !v)}
                            style={{ paddingLeft: 5, margin: '10px 0 3px' }}
                            className="flex items-center gap-1.5 text-[10px] text-text-muted hover:text-text-primary transition-colors cursor-default"
                          >
                            <svg
                              width="8"
                              height="8"
                              viewBox="0 0 24 24"
                              fill="currentColor"
                              className={`transition-transform ${doneOpen ? 'rotate-90' : ''}`}
                            >
                              <path d="M8 5l8 7-8 7z" />
                            </svg>
                            Done ({done.length})
                          </button>
                          {doneOpen && done.map(renderProject)}
                        </>
                      )}
                    </>
                  )
                }

                const sessionFolder = (id: string): string | undefined =>
                  projectFolders.sessionAssignments[id]
                const projectFolder = (group: DirectoryGroup): string | undefined =>
                  projectFolders.assignments[group.projectKey || group.cwd]
                // A thread filed in a folder leaves its project's list; a project left with
                // none of its threads shows nothing.
                const looseGroups = visibleGroups
                  .map((group) => ({
                    ...group,
                    sessions: group.sessions.filter((info) => !sessionFolder(info.sessionId))
                  }))
                  .filter(
                    (group, i) =>
                      group.sessions.length > 0 || visibleGroups[i].sessions.length === 0
                  )
                return (
                  <>
                    {looseGroups
                      .filter((group) => !projectFolder(group))
                      .map((group) => renderGroup(group))}
                    {tabFolders.map((folder) => {
                      const projects = looseGroups.filter(
                        (group) => projectFolder(group) === folder.id
                      )
                      const threadGroups = visibleGroups
                        .map((group) => ({
                          ...group,
                          sessions: group.sessions.filter(
                            (info) => sessionFolder(info.sessionId) === folder.id
                          )
                        }))
                        .filter((group) => group.sessions.length > 0)
                      const count =
                        projects.reduce((n, group) => n + group.sessions.length, 0) +
                        threadGroups.reduce((n, group) => n + group.sessions.length, 0)
                      // Review-ready threads (and the groups holding them) go on top.
                      const ordered = orderFolderGroups(
                        [
                          ...projects.map((group) => ({
                            group,
                            sessions: group.sessions,
                            filed: false
                          })),
                          ...threadGroups.map((group) => ({
                            group,
                            sessions: group.sessions,
                            filed: true
                          }))
                        ],
                        reviewReady
                      )
                      return (
                        <ProjectFolderRow key={folder.id} folder={folder} count={count}>
                          {ordered.map(({ group, sessions, filed }) =>
                            filed
                              ? renderGroup(
                                  { ...group, sessions },
                                  {
                                    // The Code tab keeps each project's header over its filed threads.
                                    flat: inChat ? true : undefined,
                                    keySuffix: `@${folder.id}`
                                  }
                                )
                              : renderGroup({ ...group, sessions })
                          )}
                          {ordered.flatMap(({ sessions }) =>
                            sessions.map((info) => (
                              <ReviewReadyWatcher key={`ready:${info.sessionId}`} info={info} />
                            ))
                          )}
                        </ProjectFolderRow>
                      )
                    })}
                  </>
                )
              })()}
            </nav>
          </div>
        )}
      </div>

      {/* Local dev server readiness bar (desktop only: it watches this machine's localhost) */}
      {window.api?.platform !== 'web' && <DevServerCard />}

      {/* Video edit progress bar (desktop only: it reads this machine's vedit files) */}
      {window.api?.platform !== 'web' && <VideoEditCard />}

      {/* claudeui:// links open as new threads (desktop only: the inbox is on this machine) */}
      {window.api?.platform !== 'web' && <LinkInboxWatcher />}

      {/* Settings panel + Footer */}
      <SettingsPanel />

      {/* Worktrees management modal */}
      {worktreesModalCwd && (
        <WorktreesModal cwd={worktreesModalCwd} onClose={onCloseWorktreesModal} />
      )}

      {/* Delete confirmation modal (session or project) */}
      {deleteTarget && (
        <DeleteConfirmModal
          kind={deleteTarget.kind}
          name={deleteTarget.kind === 'session' ? deleteTarget.title : deleteTarget.folderName}
          path={
            deleteTarget.kind !== 'session'
              ? `~/.claude/projects/${deleteTarget.projectKey}/`
              : // Only a Claude session has a file under `~/.claude/projects`:
                // Codex and opencode keep theirs in the engine's own store, pi
                // under `~/.pi`. Naming one here would be a fabricated path, so
                // for every other engine the session id is the honest detail.
                deleteTarget.engineId && deleteTarget.engineId !== 'claude'
                ? deleteTarget.sessionId
                : `~/.claude/projects/${deleteTarget.projectKey}/${deleteTarget.sessionId}.jsonl`
          }
          sessionCount={deleteTarget.kind === 'project' ? deleteTarget.sessionCount : undefined}
          branches={
            deleteTarget.kind === 'session' && deleteTarget.engineId === 'codex'
              ? (deletePlan?.nodes.filter((node) => node.depth > 0) ?? [])
              : undefined
          }
          sessionPaths={
            deleteTarget.kind === 'project'
              ? deleteTarget.claudeFiles.sessionFiles.map(
                  (f) => `~/.claude/projects/${f.projectKey}/${f.sessionId}.jsonl`
                )
              : undefined
          }
          folderKept={deleteTarget.kind === 'project' && !deleteTarget.claudeFiles.removeDir}
          onConfirm={onConfirmDelete}
          onCancel={onCancelDelete}
        />
      )}

      {/* Worktree cleanup modal (on session removal) */}
      {cleanupWorktree && (
        <WorktreeCleanupModal
          worktreeInfo={cleanupWorktree.worktreeInfo}
          onKeep={onWorktreeCleanupKeep}
          onRemove={onWorktreeCleanupRemove}
          onCancel={onWorktreeCleanupCancel}
        />
      )}
    </div>
  )
}
