import type { ChatMessage } from './types'

/** A GitHub pull request page: `https://github.com/<owner>/<repo>/pull/<number>`. */
const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g

/** The whole string is one pull request URL (what `gh pr view` is allowed to be handed). */
export function isPrUrl(value: unknown): value is string {
  return typeof value === 'string' && new RegExp(`^${PR_URL.source}$`).test(value)
}

function lastMatch(text: string): string | null {
  const matches = text.match(PR_URL)
  return matches ? matches[matches.length - 1] : null
}

/**
 * The last pull request the conversation mentions: in what was said, in a tool's
 * input, or in a tool's output (`gh pr create` prints the new PR's URL). This is
 * the PR the thread is dealing with, whatever branch its folder has checked out.
 */
export function lastPrUrl(messages: readonly ChatMessage[] | undefined): string | null {
  if (!messages) return null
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
      const url = typeof text === 'string' ? lastMatch(text) : null
      if (url) return url
    }
  }
  return null
}
