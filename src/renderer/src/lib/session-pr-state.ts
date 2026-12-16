import { useEffect, useState } from 'react'
import type { BranchPrInfo, SessionInfo } from '../../../shared/types'
import { lastPrUrl } from '../../../shared/pr-url'
import { useSessionStore } from '../stores/session-store'

const TTL_MS = 120_000
const NONE: BranchPrInfo = { state: 'none', url: null }

const stateCache = new Map<string, { info: BranchPrInfo; at: number }>()
const stateInFlight = new Map<string, Promise<BranchPrInfo>>()

/** One `gh` call per pull request per TTL, shared by every row that links to it. */
function loadPrState(url: string): Promise<BranchPrInfo> {
  const hit = stateCache.get(url)
  if (hit && Date.now() - hit.at < TTL_MS) return Promise.resolve(hit.info)
  const pending = stateInFlight.get(url)
  if (pending) return pending
  const request = (window.api?.gitGetPrState?.(url) ?? Promise.resolve(NONE))
    .catch(() => NONE)
    .then((reply) => {
      const info = reply && typeof reply === 'object' && 'state' in reply ? reply : NONE
      stateCache.set(url, { info, at: Date.now() })
      stateInFlight.delete(url)
      return info
    })
  stateInFlight.set(url, request)
  return request
}

/** A closed thread's PR link, re-read only after the thread has new activity. */
const urlCache = new Map<string, { url: string | null; activity: number }>()

function loadPrUrl(sessionId: string, cwd: string, activity: number): Promise<string | null> {
  const hit = urlCache.get(sessionId)
  if (hit && hit.activity === activity) return Promise.resolve(hit.url)
  return (window.api?.sessionGetPrUrl?.(sessionId, cwd) ?? Promise.resolve(null))
    .catch(() => null)
    .then((url) => {
      const found = typeof url === 'string' ? url : null
      urlCache.set(sessionId, { url: found, activity })
      return found
    })
}

/**
 * The last pull request this thread mentions, and that PR's state. A thread that
 * never mentions one has no PR, whatever branch its folder has checked out.
 */
export function useSessionPr(info: SessionInfo): BranchPrInfo {
  const { sessionId } = info
  const cwd = useSessionStore((s) => s.sessions[sessionId]?.cwd || info.cwd)
  // An open thread's messages are in memory: scan them when a message or block lands or
  // the turn ends, not on every streamed token. Null when they are not loaded.
  const liveKey = useSessionStore((s) => {
    const sess = s.sessions[sessionId]
    if (!sess || sess.evicted || sess.messages.length === 0) return null
    const last = sess.messages[sess.messages.length - 1]
    return `${sess.messages.length}:${last.content.length}:${sess.status?.state ?? ''}`
  })
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (liveKey !== null) {
      setUrl(lastPrUrl(useSessionStore.getState().sessions[sessionId]?.messages))
      return
    }
    if (!cwd) return
    let live = true
    void loadPrUrl(sessionId, cwd, info.lastActivityAt).then((next) => {
      if (live) setUrl(next)
    })
    return () => {
      live = false
    }
  }, [sessionId, cwd, liveKey, info.lastActivityAt])

  const [pr, setPr] = useState<BranchPrInfo>(NONE)
  useEffect(() => {
    if (!url) return
    setPr(stateCache.get(url)?.info ?? NONE)
    let live = true
    const refresh = (): void => {
      void loadPrState(url).then((next) => {
        if (live) setPr(next)
      })
    }
    refresh()
    const timer = setInterval(refresh, TTL_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [url])
  return url ? pr : NONE
}
