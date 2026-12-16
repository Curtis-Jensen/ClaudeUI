import { useEffect, useMemo, useState } from 'react'
import type { BranchPrInfo, BranchPrState, SessionInfo } from '../../../shared/types'

/** A pull request GitHub knows, as a thread's sidebar row shows it. */
export type SessionPr = BranchPrInfo & { state: Exclude<BranchPrState, 'none'> }
import { prUrls } from '../../../shared/pr-url'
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

/** A closed thread's PR links, re-read only after the thread has new activity. */
const urlCache = new Map<string, { urls: string[]; activity: number }>()

function loadPrUrls(sessionId: string, cwd: string, activity: number): Promise<string[]> {
  const hit = urlCache.get(sessionId)
  if (hit && hit.activity === activity) return Promise.resolve(hit.urls)
  return (window.api?.sessionGetPrUrls?.(sessionId, cwd) ?? Promise.resolve([]))
    .catch(() => [])
    .then((reply) => {
      const urls = Array.isArray(reply) ? reply.filter((u) => typeof u === 'string') : []
      urlCache.set(sessionId, { urls, activity })
      return urls
    })
}

/**
 * The pull requests this thread mentions, most recently mentioned first, with each
 * one's state. Links GitHub has no PR for are left out. A thread that never mentions
 * one has none, whatever branch its folder has checked out.
 */
export function useSessionPrs(info: SessionInfo): SessionPr[] {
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
  // Joined so a re-scan that finds the same links changes nothing downstream.
  const [urlKey, setUrlKey] = useState('')
  useEffect(() => {
    if (liveKey !== null) {
      setUrlKey(prUrls(useSessionStore.getState().sessions[sessionId]?.messages).join('\n'))
      return
    }
    if (!cwd) return
    let live = true
    void loadPrUrls(sessionId, cwd, info.lastActivityAt).then((next) => {
      if (live) setUrlKey(next.join('\n'))
    })
    return () => {
      live = false
    }
  }, [sessionId, cwd, liveKey, info.lastActivityAt])

  const urls = useMemo(() => (urlKey ? urlKey.split('\n') : []), [urlKey])
  const [states, setStates] = useState<Record<string, BranchPrInfo>>({})
  useEffect(() => {
    if (urls.length === 0) return
    setStates(Object.fromEntries(urls.map((u) => [u, stateCache.get(u)?.info ?? NONE])))
    let live = true
    const refresh = (): void => {
      for (const url of urls) {
        void loadPrState(url).then((next) => {
          if (live) setStates((prev) => (prev[url] === next ? prev : { ...prev, [url]: next }))
        })
      }
    }
    refresh()
    const timer = setInterval(refresh, TTL_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [urls])

  return useMemo(
    () => urls.map((u) => states[u] ?? NONE).filter((pr): pr is SessionPr => pr.state !== 'none'),
    [urls, states]
  )
}
