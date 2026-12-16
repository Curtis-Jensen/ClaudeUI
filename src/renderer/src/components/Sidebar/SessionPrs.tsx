import { useCallback, useEffect, useRef, useState } from 'react'
import type { SessionPr as Pr } from '../../lib/session-pr-state'
import { useSessionStore } from '../../stores/session-store'
import { BranchPrIcon } from './BranchPrIcon'

/** Height of one list row plus the list's padding, to tell whether it fits below the badge. */
const ROW_PX = 26
const PAD_PX = 8
const GAP_PX = 4

export interface PrListMenu {
  style: React.CSSProperties | null
  show: (anchor: HTMLElement, count: number) => void
  hide: () => void
  keep: () => void
}

/**
 * Where the thread's PR list sits while the pointer is on its badge or on the list.
 * Leaving starts a short close timer, so the pointer can cross the gap between them.
 */
export function usePrListMenu(): PrListMenu {
  const [style, setStyle] = useState<React.CSSProperties | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const keep = useCallback(() => window.clearTimeout(timer.current), [])
  const show = useCallback(
    (anchor: HTMLElement, count: number) => {
      keep()
      // Fixed inside the app's `zoom: uiFontScale` subtree, so page px are divided by
      // it (the sidebar's right-click menus do the same).
      const zoom = useSessionStore.getState().settings.uiFontScale || 1
      const r = anchor.getBoundingClientRect()
      const height = count * ROW_PX + PAD_PX
      const below = r.bottom / zoom + GAP_PX
      const fits = below + height <= window.innerHeight / zoom
      setStyle({
        left: r.left / zoom,
        ...(fits ? { top: below } : { bottom: window.innerHeight / zoom - r.top / zoom + GAP_PX })
      })
    },
    [keep]
  )
  const hide = useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setStyle(null), 150)
  }, [])
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return { style, show, hide, keep }
}

/**
 * A row's pull request mark: the most recently mentioned PR, and `+N` when the thread
 * mentions more. Hovering a mark with more opens the list of all of them.
 */
export function SessionPrBadge({
  prs,
  menu,
  className = '',
  style
}: {
  prs: Pr[]
  menu: PrListMenu
  className?: string
  style?: React.CSSProperties
}): React.JSX.Element {
  const [first] = prs
  const more = prs.length - 1
  return (
    <span
      data-testid="SessionItem.prs"
      className={`shrink-0 flex items-center gap-1 ${className}`}
      style={style}
      onMouseEnter={more > 0 ? (e) => menu.show(e.currentTarget, prs.length) : undefined}
      onMouseLeave={more > 0 ? menu.hide : undefined}
    >
      <BranchPrIcon state={first.state} url={first.url} title={first.title} tooltip={more === 0} />
      {more > 0 && (
        <span data-testid="SessionItem.prMore" className="text-[10px] text-text-muted">
          +{more}
        </span>
      )}
    </span>
  )
}

/** Every pull request the thread mentions, newest first; each row opens its PR on GitHub. */
export function SessionPrList({
  prs,
  menu
}: {
  prs: Pr[]
  menu: PrListMenu
}): React.JSX.Element | null {
  if (!menu.style) return null
  return (
    <div
      data-testid="SessionItem.prList"
      role="menu"
      className="fixed z-50 py-1 max-w-[360px] rounded-lg bg-bg-tertiary border border-border shadow-lg"
      style={menu.style}
      onMouseEnter={menu.keep}
      onMouseLeave={menu.hide}
    >
      {prs.map((pr) => (
        <a
          key={pr.url}
          role="menuitem"
          href={pr.url ?? undefined}
          target="_blank"
          rel="noreferrer"
          title={pr.title}
          className="flex items-center gap-2 px-2.5 h-[26px] text-[12px] text-text-secondary hover:text-text-primary hover:bg-bg-hover cursor-pointer"
        >
          <BranchPrIcon state={pr.state} url={pr.url} link={false} tooltip={false} />
          <span className="truncate">{pr.title ?? pr.url}</span>
        </a>
      ))}
    </div>
  )
}
