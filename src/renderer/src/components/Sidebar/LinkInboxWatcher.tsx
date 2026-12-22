import { useEffect } from 'react'
import { v4 as uuid } from 'uuid'
import type { LinkRequest } from '../../../../shared/types'
import { isInsideOrEqual } from '../../../../shared/profile'
import { useSessionStore } from '../../stores/session-store'
import { useAppMode, useProfile } from '../../lib/profile'
import { mostRecentProject } from '../../lib/last-project'

const POLL_MS = 1_500

/** A new thread with the link's prompt waiting in the composer (not sent). */
function openLinkRequest(request: LinkRequest): void {
  const { chatDir } = useProfile.getState()
  const cwd =
    request.cwd ?? mostRecentProject(useSessionStore.getState().directories)?.cwd ?? chatDir
  if (!cwd) return
  // The sidebar lists the tab the thread belongs to.
  if (chatDir) useAppMode.getState().setMode(isInsideOrEqual(chatDir, cwd) ? 'chat' : 'code')
  useSessionStore.getState().createNewSession(uuid(), cwd)
  useSessionStore.getState().setDraftText(request.prompt)
}

/**
 * Opens claudeui:// links (core/services/link-inbox.ts), such as the Daily Board's
 * "Ask Claude" button. Renders nothing.
 */
export function LinkInboxWatcher(): null {
  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async (): Promise<void> => {
      let requests: LinkRequest[] = []
      try {
        requests = await window.api.takeLinkRequests()
      } catch {
        // A host without the channel (an older server): no links.
      }
      // Taken links are gone from the inbox, so they open even if the sidebar just unmounted.
      requests.forEach(openLinkRequest)
      if (!cancelled) timer = setTimeout(poll, POLL_MS)
    }
    void poll()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [])
  return null
}
