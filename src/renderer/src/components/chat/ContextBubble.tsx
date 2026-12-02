import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ContextSources } from '../../lib/context-sources'
import { useActiveSession } from '../../stores/session-store'
import { FileViewer } from '../FilesPanel/FileViewer'

/**
 * A little thought bubble over the face: how many skills and memories this conversation has drawn
 * on. Hovering or clicking it opens the list, and clicking a name there opens that skill's or
 * memory's file in the app. The project's MEMORY.md is always listed when it has one, since every
 * Claude session starts with it loaded. It is not drawn at all until something comes up.
 */
export function ContextBubble({ sources }: { sources: ContextSources }): React.JSX.Element | null {
  const [pinned, setPinned] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [viewing, setViewing] = useState<string | null>(null)
  // Why a skill's file could not be found, by skill name.
  const [missing, setMissing] = useState<Record<string, string>>({})
  const cwd = useActiveSession((s) => s.cwd)
  const engineId = useActiveSession((s) => s.status.engineId)
  // Claude Code loads the project's MEMORY.md into every session without a tool call, so it is
  // looked up from the session's folder rather than found in the conversation.
  const [memoryIndex, setMemoryIndex] = useState<string | null>(null)
  useEffect(() => {
    setMemoryIndex(null)
    const find = window.api?.findMemoryIndex
    if (!find || !cwd || engineId !== 'claude') return
    let cancelled = false
    find(cwd)
      .then((file) => {
        if (!cancelled) setMemoryIndex(file)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [cwd, engineId])
  const { skills } = sources
  const memories = memoryIndex
    ? [{ name: 'MEMORY.md', path: memoryIndex }, ...sources.memories]
    : sources.memories
  const count = skills.length + memories.length
  if (count === 0) return null
  const open = pinned || hovered

  const openSkill = async (name: string): Promise<void> => {
    const find = window.api?.findSkillFile
    const res = find
      ? await find(name, cwd ?? undefined).catch((e: unknown) => ({ error: String(e) }))
      : { error: 'Restart ClaudeUI to open skills from here.' }
    if ('path' in res) setViewing(res.path)
    else setMissing((was) => ({ ...was, [name]: res.error }))
  }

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
          <SourceList
            title="Skills"
            items={skills.map((name) => ({ key: name, name, error: missing[name] }))}
            onOpen={(item) => void openSkill(item.name)}
          />
          <SourceList
            title="Memories"
            items={memories.map((memory) => ({ key: memory.path, name: memory.name }))}
            onOpen={(item) => setViewing(item.key)}
          />
        </div>
      )}
      {viewing && <SourceViewer absPath={viewing} onClose={() => setViewing(null)} />}
    </div>
  )
}

type Item = { key: string; name: string; error?: string }

function SourceList({
  title,
  items,
  onOpen
}: {
  title: string
  items: Item[]
  onOpen: (item: Item) => void
}): React.JSX.Element | null {
  if (items.length === 0) return null
  return (
    <div className="mb-1.5 last:mb-0">
      <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-text-muted">
        {title}
      </div>
      <ul className="space-y-0.5">
        {items.map((item) => (
          <li key={item.key}>
            <button
              type="button"
              data-testid="ContextBubble.item"
              data-enter-sends
              onClick={() => onOpen(item)}
              title="Open"
              className="cursor-pointer break-words text-left text-[12px] leading-snug text-text-primary underline-offset-2 hover:text-accent hover:underline"
            >
              {item.name}
            </button>
            {item.error && (
              <div className="text-[10px] leading-tight text-text-muted">{item.error}</div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The opened skill or memory, in the Files panel's viewer, over the middle of the window. */
function SourceViewer({
  absPath,
  onClose
}: {
  absPath: string
  onClose: () => void
}): React.JSX.Element {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return createPortal(
    <div
      data-testid="ContextBubble.viewer"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-8 animate-fade-in"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="flex h-full max-h-[800px] w-full max-w-[900px] flex-col overflow-hidden rounded-xl border border-border-bright bg-bg-secondary shadow-xl">
        <FileViewer absPath={absPath} onBack={onClose} />
      </div>
    </div>,
    document.body
  )
}
