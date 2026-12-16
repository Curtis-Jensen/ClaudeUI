import type { ChatMessage } from './types'

/** A GitHub pull request page: `https://github.com/<owner>/<repo>/pull/<number>`. */
const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g

/** The whole string is one pull request URL (what `gh pr view` is allowed to be handed). */
export function isPrUrl(value: unknown): value is string {
  return typeof value === 'string' && new RegExp(`^${PR_URL.source}$`).test(value)
}

/**
 * Every pull request the conversation mentions, most recently mentioned first, each
 * once: in what was said, in a tool's input, or in a tool's output (`gh pr create`
 * prints the new PR's URL). These are the PRs the thread is dealing with, whatever
 * branch its folder has checked out.
 */
export function prUrls(messages: readonly ChatMessage[] | undefined): string[] {
  if (!messages) return []
  const found: string[] = []
  const seen = new Set<string>()
  for (let m = messages.length - 1; m >= 0; m--) {
    const blocks = messages[m].content
    for (let b = blocks.length - 1; b >= 0; b--) {
      const block = blocks[b]
      const text =
        block.type === 'text'
          ? block.text
          : block.type === 'tool_result'
            ? block.toolResult
            : block.type === 'tool_use'
              ? JSON.stringify(block.toolInput ?? '')
              : ''
      const matches = typeof text === 'string' ? text.match(PR_URL) : null
      if (!matches) continue
      for (let i = matches.length - 1; i >= 0; i--) {
        // GitHub ignores the case of owner and repo, so one PR can be written two ways.
        const key = matches[i].toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        found.push(matches[i])
      }
    }
  }
  return found
}

/** The pull request the conversation mentioned last, or null. */
export function lastPrUrl(messages: readonly ChatMessage[] | undefined): string | null {
  return prUrls(messages)[0] ?? null
}
