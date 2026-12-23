/**
 * How the sidebar lists threads: by project (a piece of work, whatever repos its threads
 * run in) or by repo (one group per folder on disk, the older view).
 *
 * Per client and purely a view, kept in localStorage like the folders; storage that is
 * missing or throws just means the default.
 */
import { useSyncExternalStore } from 'react'

const KEY = 'sidebar.grouping'

export type SidebarGrouping = 'project' | 'repo'

function load(): SidebarGrouping {
  try {
    return localStorage.getItem(KEY) === 'repo' ? 'repo' : 'project'
  } catch {
    return 'project'
  }
}

let state: SidebarGrouping = load()
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setSidebarGrouping(next: SidebarGrouping): void {
  state = next
  try {
    localStorage.setItem(KEY, next)
  } catch {
    /* private window or blocked storage: the choice lasts for this page only */
  }
  for (const listener of listeners) listener()
}

export function useSidebarGrouping(): SidebarGrouping {
  return useSyncExternalStore(subscribe, () => state)
}

/** Test seam: re-read storage. */
export function resetSidebarGroupingForTests(): void {
  state = load()
  for (const listener of listeners) listener()
}
