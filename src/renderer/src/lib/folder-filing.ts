/**
 * The client half of session_start's `folder` (ADR-104): the host emits
 * `session:file-in-folder` for a session an agent started, and this client files the
 * thread in its own sidebar folder of that name (folders are per-client view state).
 */
import { isInsideOrEqual } from '../../../shared/profile'
import { resolveRekeyed } from '../stores/replica'
import { useProfile } from './profile'
import { fileSessionInFolderNamed, type FolderMode } from './project-folders'

/** The sidebar tab a thread in `cwd` lists under, decided as the sidebar decides it. */
export function folderModeFor(cwd: string, chatDir: string | null | undefined): FolderMode {
  return chatDir && cwd && isInsideOrEqual(chatDir, cwd) ? 'chat' : 'code'
}

/** Handle one `session:file-in-folder` event's args; anything malformed is ignored. */
export function fileRequestedSession(routingId: unknown, data: unknown): void {
  if (typeof routingId !== 'string' || !routingId) return
  if (!data || typeof data !== 'object') return
  const { folder, cwd } = data as { folder?: unknown; cwd?: unknown }
  if (typeof folder !== 'string' || !folder.trim()) return
  const mode = folderModeFor(typeof cwd === 'string' ? cwd : '', useProfile.getState().chatDir)
  // The engine may already have re-keyed the session to its own id on this client.
  fileSessionInFolderNamed(resolveRekeyed(routingId), folder, mode)
}
