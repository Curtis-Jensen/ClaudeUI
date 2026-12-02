import { useState } from 'react'
import type { ContextSources } from '../../lib/context-sources'

/**
 * A little thought bubble over the face: how many skills and memories this conversation has drawn
 * on. Hovering or clicking it opens the list. It is not drawn at all until something comes up.
 */
export function ContextBubble({ sources }: { sources: ContextSources }): React.JSX.Element | null {
  const [pinned, setPinned] = useState(false)
  const [hovered, setHovered] = useState(false)
  const { skills, memories } = sources
  const count = skills.length + memories.length
  if (count === 0) return null
  const open = pinned || hovered

  return (
    <div
      data-testid="ContextBubble"
      className="pointer-events-auto relative flex flex-col items-center animate-fade-in"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <button
        type="button"
        data-testid="ContextBubble.button"
        data-enter-sends
        aria-expanded={open}
        onClick={() => setPinned((was) => !was)}
        title="Skills and memories in this conversation"
        className="flex h-6 cursor-pointer items-center gap-1 rounded-full border border-border bg-bg-tertiary px-2 text-[11px] font-semibold text-text-secondary shadow-sm transition-colors hover:text-text-primary"
      >
        <span aria-hidden>💭</span>
        {count}
      </button>
      {/* The thought bubble's trail of dots, down toward the face. */}
      <span
        aria-hidden
        className="mt-0.5 h-1.5 w-1.5 rounded-full border border-border bg-bg-tertiary"
      />
      <span
        aria-hidden
        className="mt-px h-1 w-1 rounded-full border border-border bg-bg-tertiary"
      />
      {open && (
        <div
          data-testid="ContextBubble.list"
          className="absolute bottom-full right-0 z-30 mb-2 w-max max-w-[260px] rounded-xl border border-border-bright bg-bg-secondary p-3 text-left shadow-xl animate-fade-in"
        >
          <SourceList title="Skills" names={skills} />
          <SourceList title="Memories" names={memories} />
        </div>
      )}
    </div>
  )
}

function SourceList({
  title,
  names
}: {
  title: string
  names: string[]
}): React.JSX.Element | null {
  if (names.length === 0) return null
  return (
    <div className="mb-1.5 last:mb-0">
      <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-text-muted">
        {title}
      </div>
      <ul className="space-y-0.5">
        {names.map((name) => (
          <li key={name} className="break-words text-[12px] leading-snug text-text-primary">
            {name}
          </li>
        ))}
      </ul>
    </div>
  )
}
