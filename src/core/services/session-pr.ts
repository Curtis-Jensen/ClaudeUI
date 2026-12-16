import { execFile } from 'node:child_process'
import type { BranchPrInfo } from '../../shared/types'
import { isPrUrl, prUrls } from '../../shared/pr-url'
import type { SessionManager } from './session-manager'
import { syncCore } from './sync-host'

const NONE: BranchPrInfo = { state: 'none', url: null }

/**
 * The pull requests a thread mentions, most recent first, read from its transcript:
 * the live copy when the main process holds it, the saved history otherwise. Any
 * failure is no PRs.
 */
export async function sessionPrUrls(
  manager: SessionManager,
  sessionId: string,
  cwd: string
): Promise<string[]> {
  try {
    const live = syncCore.getCanonicalState().sessions[sessionId]
    const messages = live?.seeded ? live.messages : await manager.getMessages(sessionId, cwd)
    return prUrls(messages)
  } catch {
    return []
  }
}

/**
 * A pull request's state, read with `gh pr view <url>`. Every failure (no `gh`,
 * not signed in, offline, timeout, not a PR URL) is `none`: the sidebar shows no
 * symbol rather than an error.
 */
export function prStateOf(url: string): Promise<BranchPrInfo> {
  if (!isPrUrl(url)) return Promise.resolve(NONE)
  return new Promise((resolve) => {
    execFile(
      'gh',
      ['pr', 'view', url, '--json', 'state,isDraft,url,title'],
      { timeout: 10_000, env: { ...process.env, GH_PROMPT_DISABLED: '1' } },
      (err, stdout) => {
        if (err) return resolve(NONE)
        try {
          const pr = JSON.parse(stdout) as {
            state?: string
            isDraft?: boolean
            url?: string
            title?: string
          }
          const found = {
            url: typeof pr.url === 'string' ? pr.url : url,
            ...(typeof pr.title === 'string' ? { title: pr.title } : {})
          }
          if (pr.state === 'MERGED') return resolve({ state: 'merged', ...found })
          if (pr.state === 'CLOSED') return resolve({ state: 'closed', ...found })
          if (pr.state === 'OPEN')
            return resolve({ state: pr.isDraft ? 'draft' : 'open', ...found })
        } catch {
          // fall through to none
        }
        resolve(NONE)
      }
    )
  })
}
