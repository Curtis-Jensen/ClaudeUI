import { useEffect, useRef } from 'react'
import { useSessionStore } from '../stores/session-store'
import { useAuthSummary } from '../stores/use-auth-summary'
import { isDrivableProvider } from '../utils/sign-in-provider'

/**
 * Opens the browser sign-in the moment a credential needs re-signing, instead
 * of waiting for a click on the pill. Curtis's rule: a re-sign should never sit
 * there unnoticed while he is away from the chat.
 *
 * Desktop only (a web client has no host browser to open). Fires once per
 * provider per problem: if he closes the dialog it stays closed until that
 * provider signs in again and later breaks again. Never interrupts a flow that
 * is already running or a dialog that is already open.
 */
export function useAutoSignIn(): void {
  const summary = useAuthSummary()
  const openSignIn = useSessionStore((s) => s.openSignIn)
  const dialogOpen = useSessionStore((s) => s.signInDialog !== null)
  /** Providers already auto-opened for their current problem. */
  const handled = useRef(new Set<string>())

  useEffect(() => {
    if (window.api.platform === 'web') return
    const broken = new Set(summary.issues.map((issue) => issue.providerId))
    // A provider that is fine again may auto-open next time it breaks.
    for (const providerId of handled.current)
      if (!broken.has(providerId)) handled.current.delete(providerId)
    if (summary.authorizing || dialogOpen) return

    const target = summary.issues.find(
      (issue) => isDrivableProvider(issue.providerId) && !handled.current.has(issue.providerId)
    )
    if (!target || !isDrivableProvider(target.providerId)) return
    handled.current.add(target.providerId)
    openSignIn({
      providerId: target.providerId,
      mode: 'reauth',
      autoStart: true,
      ...(target.accountId ? { accountId: target.accountId } : {}),
      ...(target.retry ? { retry: target.retry } : {})
    })
  }, [summary, dialogOpen, openSignIn])
}
