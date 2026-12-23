/**
 * Which coordinators this client has unfolded in the By project sidebar.
 *
 * The reverse of `collapsed-parents.ts`: in a project a coordinator starts folded, its
 * threads tucked under it, so what is remembered is the few the user opened. Per client,
 * never replicated, kept in localStorage; storage that is missing or throws just means
 * everything starts folded.
 */
import { useSyncExternalStore } from 'react'

const KEY = 'sidebar.openCoordinators'

function load(): ReadonlySet<string> {
  try {
    const raw = localStorage.getItem(KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return new Set(
      Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
    )
  } catch {
    return new Set()
  }
}

let open: ReadonlySet<string> = load()
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function commit(next: ReadonlySet<string>): void {
  open = next
  try {
    localStorage.setItem(KEY, JSON.stringify([...next]))
  } catch {
    /* private window or blocked storage: the folding lasts for this page only */
  }
  for (const listener of listeners) listener()
}

export function toggleCoordinatorOpen(sessionId: string): void {
  const next = new Set(open)
  if (!next.delete(sessionId)) next.add(sessionId)
  commit(next)
}

/** Unfold a coordinator (opening one of its threads brings that thread on screen). */
export function openCoordinator(sessionId: string): void {
  if (!open.has(sessionId)) commit(new Set([...open, sessionId]))
}

export function useOpenCoordinators(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => open)
}

/** Test seam: forget the folding and re-read storage. */
export function resetOpenCoordinatorsForTests(): void {
  open = load()
  for (const listener of listeners) listener()
}
