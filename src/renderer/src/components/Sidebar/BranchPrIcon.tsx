import type { BranchPrState } from '../../../../shared/types'

const LABEL: Record<Exclude<BranchPrState, 'none'>, string> = {
  open: 'Pull request open',
  draft: 'Pull request draft',
  merged: 'Pull request merged',
  closed: 'Pull request closed'
}

const COLOR: Record<Exclude<BranchPrState, 'none'>, string> = {
  open: '#3fb950',
  draft: '#8b949e',
  merged: '#a371f7',
  closed: '#f85149'
}

/** `owner/repo` and the number from a github.com pull request URL. */
function prRef(url: string | null): { repo: string; number: string } | null {
  const m = url?.match(/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/)
  return m ? { repo: m[1], number: m[2] } : null
}

/**
 * A pull-request status mark for a session row: its state icon and number, so each
 * thread shows which PR it is about. The row draws nothing for `none`.
 */
export function BranchPrIcon({
  state,
  url,
  title,
  link = true,
  tooltip = true,
  className = '',
  style
}: {
  state: Exclude<BranchPrState, 'none'>
  url: string | null
  title?: string
  /** False inside something that is already the link (the PR list's rows). */
  link?: boolean
  /** False where a fuller list shows on hover instead. */
  tooltip?: boolean
  className?: string
  style?: React.CSSProperties
}): React.JSX.Element {
  const Tag = url && link ? 'a' : 'span'
  const ref = prRef(url)
  const hint = [
    ref ? `${LABEL[state]}: ${ref.repo} #${ref.number}` : LABEL[state],
    title,
    url ? 'Click to open on GitHub' : undefined
  ]
    .filter(Boolean)
    .join('\n')
  return (
    <Tag
      data-testid="SessionItem.prState"
      data-state={state}
      title={tooltip ? hint : undefined}
      className={`shrink-0 flex items-center gap-0.5 text-[10px] tabular-nums ${Tag === 'a' ? 'cursor-pointer hover:brightness-125' : ''} ${className}`}
      style={{ color: COLOR[state], ...style }}
      {...(Tag === 'a' ? { href: url ?? undefined, target: '_blank', rel: 'noreferrer' } : {})}
      // The row selects the session on a click and starts a drag on a press: neither is meant for the link.
      onClick={link ? (e) => e.stopPropagation() : undefined}
      onDoubleClick={link ? (e) => e.stopPropagation() : undefined}
      draggable={false}
    >
      <svg
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={state === 'draft' ? '3 2.5' : undefined}
        role="img"
        aria-label={LABEL[state]}
      >
        {state === 'merged' ? (
          <>
            <circle cx="6" cy="6" r="3" />
            <circle cx="6" cy="18" r="3" />
            <circle cx="18" cy="12" r="3" />
            <path d="M6 9v6" />
            <path d="M9 6c5 0 6 3 6 6" />
          </>
        ) : state === 'closed' ? (
          <>
            <circle cx="6" cy="6" r="3" />
            <circle cx="6" cy="18" r="3" />
            <path d="M6 9v6" />
            <path d="M15 15l6 6" />
            <path d="M21 15l-6 6" />
          </>
        ) : (
          <>
            <circle cx="6" cy="6" r="3" />
            <circle cx="6" cy="18" r="3" />
            <circle cx="18" cy="18" r="3" />
            <path d="M6 9v6" />
            <path d="M18 15V9a3 3 0 00-3-3h-3" />
          </>
        )}
      </svg>
      {ref && <span data-testid="SessionItem.prNumber">#{ref.number}</span>}
    </Tag>
  )
}
