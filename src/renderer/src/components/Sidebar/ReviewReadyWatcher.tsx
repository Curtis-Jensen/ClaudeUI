import { useEffect } from 'react'
import type { SessionInfo } from '../../../../shared/types'
import { useSessionPrs } from '../../lib/session-pr-state'
import { useOpenPrSessions } from '../../lib/review-ready'

/**
 * Reports whether one thread of an open sidebar folder has an open pull request, so the
 * folder can list review-ready threads first (lib/review-ready.ts). Renders nothing; the
 * PR lookups are the same cached ones the thread's row makes.
 */
export function ReviewReadyWatcher({ info }: { info: SessionInfo }): null {
  const prs = useSessionPrs(info)
  const open = prs.some((pr) => pr.state === 'open')
  useEffect(() => {
    useOpenPrSessions.getState().setOpenPr(info.sessionId, open)
  }, [info.sessionId, open])
  return null
}
