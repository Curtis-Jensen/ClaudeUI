/**
 * Projects the user pinned in the sidebar's Code tab.
 *
 * A pinned project sits at the top of the list and is left out of "Select all",
 * so hiding everything at once leaves it in place. Per client and kept in
 * localStorage like the project names; storage that is missing or throws just
 * means nothing is pinned. Keyed by the project's key (or its cwd when it has none).
 */
import { useSyncExternalStore } from 'react'

const KEY = 'sidebar.pinnedProjects'

function load(): ReadonlySet<string> {
  try {
    const raw = localStorage.getItem(KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((k): k is string => typeof k === 'string' && !!k))
  } catch {
    return new Set()
  }
}

let pinned: ReadonlySet<string> = load()
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Pin or unpin a project. */
export function setProjectPinned(key: string, pin: boolean): void {
  if (pinned.has(key) === pin) return
  const next = new Set(pinned)
  if (pin) next.add(key)
  else next.delete(key)
  pinned = next
  try {
    localStorage.setItem(KEY, JSON.stringify([...next]))
  } catch {
    /* private window or blocked storage: the pin lasts for this page only */
  }
  for (const listener of listeners) listener()
}

export function usePinnedProjects(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => pinned)
}

/** Test seam: forget the pins and re-read storage. */
export function resetPinnedProjectsForTests(): void {
  pinned = load()
  for (const listener of listeners) listener()
}
