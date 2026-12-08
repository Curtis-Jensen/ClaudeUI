import { useEffect, useState } from 'react'
import type { ArtifactGalleryItem } from '../../../../shared/types'
import { openSessionById } from '../../lib/session-links'
import { FileViewer } from '../FilesPanel/FileViewer'

interface Props {
  onClose: () => void
}

const BTN =
  'text-[11px] px-2 py-0.5 rounded border border-border text-text-secondary hover:bg-bg-hover hover:text-text-primary transition-colors cursor-pointer'

type Load =
  | { status: 'loading' }
  | { status: 'ready'; items: ArtifactGalleryItem[] }
  | { status: 'error'; error: string }

function timeAgo(ms: number): string {
  const minutes = Math.floor((Date.now() - ms) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d ago`
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** Cards the user moved between Pages and Games, by claude.ai link; this client only. */
type Moved = Record<string, 'game' | 'page'>
const MOVED_KEY = 'claudeui:artifact-gallery:moved'
/** claude.ai links of cards the user hid from the page; this client only. */
const HIDDEN_KEY = 'claudeui:artifact-gallery:hidden'

function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function store(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Not saved; the change still holds until the page closes.
  }
}

/** The project folder's own name, e.g. "claudeui-trial". */
const projectName = (cwd: string): string => cwd.split('/').filter(Boolean).pop() ?? ''

/**
 * Full-window page of every artifact published from any Claude chat, each with a
 * screenshot (main/services/artifact-gallery.ts). A card opens the artifact in the
 * in-app viewer; its buttons jump to the chat that made it or the claude.ai link.
 */
export function ArtifactGallery({ onClose }: Props): React.JSX.Element {
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [viewing, setViewing] = useState<string | null>(null)
  const [moved, setMoved] = useState<Moved>(() => readStored(MOVED_KEY, {}))
  const [hidden, setHidden] = useState<string[]>(() => readStored(HIDDEN_KEY, []))
  const [showHidden, setShowHidden] = useState(false)
  const isGame = (item: ArtifactGalleryItem): boolean =>
    moved[item.url] ? moved[item.url] === 'game' : item.isGame
  const toggleSection = (item: ArtifactGalleryItem): void => {
    const next: Moved = { ...moved, [item.url]: isGame(item) ? 'page' : 'game' }
    setMoved(next)
    store(MOVED_KEY, next)
  }
  // Hiding only takes the card off this page: the artifact and its saved copy stay.
  const setHiddenTo = (item: ArtifactGalleryItem, isHidden: boolean): void => {
    const next = isHidden ? [...hidden, item.url] : hidden.filter((url) => url !== item.url)
    setHidden(next)
    store(HIDDEN_KEY, next)
  }
  const shown = load.status === 'ready' ? load.items.filter((i) => !hidden.includes(i.url)) : []
  const hiddenItems =
    load.status === 'ready' ? load.items.filter((i) => hidden.includes(i.url)) : []

  useEffect(() => {
    let cancelled = false
    const list = window.api?.listArtifacts
    if (!list) {
      setLoad({ status: 'error', error: 'The Artifacts page needs a restart of ClaudeUI to load.' })
      return
    }
    list()
      .then((items) => !cancelled && setLoad({ status: 'ready', items }))
      .catch(
        (e: unknown) =>
          !cancelled &&
          setLoad({ status: 'error', error: e instanceof Error ? e.message : String(e) })
      )
    return () => {
      cancelled = true
    }
  }, [])

  // Esc backs out of the viewer first, then closes the page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (viewing) setViewing(null)
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [viewing, onClose])

  const openChat = (sessionId: string): void => {
    onClose()
    void openSessionById(sessionId)
  }

  return (
    <div data-testid="ArtifactGallery" className="fixed inset-0 z-40 flex flex-col bg-bg-primary">
      {/* Covers the window's title bar, so the bar is a drag handle clear of the traffic lights. */}
      <div className="shrink-0 flex items-center gap-2 h-12 pl-20 pr-4 border-b border-border [-webkit-app-region:drag] [&>*]:[-webkit-app-region:no-drag]">
        <span className="text-[14px] text-text-primary font-medium flex-1">
          Artifacts{' '}
          {load.status === 'ready' && (
            <span className="font-mono text-text-muted text-[12px]">{shown.length}</span>
          )}
        </span>
        <button
          data-testid="ArtifactGallery.close"
          onClick={onClose}
          className="w-7 h-7 flex items-center justify-center rounded text-text-muted hover:text-text-primary hover:bg-bg-hover transition-colors cursor-default"
          title="Close (Esc)"
        >
          ✕
        </button>
      </div>

      {viewing && (
        <div className="flex-1 min-h-0 flex flex-col">
          <FileViewer absPath={viewing} onBack={() => setViewing(null)} backLabel="← Artifacts" />
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto p-6" hidden={viewing !== null}>
        {load.status === 'loading' && (
          <div className="text-[13px] text-text-muted">Looking through your chats…</div>
        )}
        {load.status === 'error' && <div className="text-[13px] text-error">{load.error}</div>}
        {load.status === 'ready' && load.items.length === 0 && (
          <div className="text-[13px] text-text-muted">No artifacts published yet.</div>
        )}
        {load.status === 'ready' &&
          [
            { label: 'Pages and tools', items: shown.filter((i) => !isGame(i)) },
            { label: 'Games', items: shown.filter((i) => isGame(i)) }
          ]
            .filter((section) => section.items.length > 0)
            .map((section) => (
              <section key={section.label} className="mb-10">
                <h2 className="mb-4 text-[13px] font-medium uppercase tracking-wide text-text-muted">
                  {section.label}{' '}
                  <span className="font-mono normal-case">{section.items.length}</span>
                </h2>
                <div className="grid gap-5 [grid-template-columns:repeat(auto-fill,minmax(260px,1fr))]">
                  {section.items.map((item) => (
                    <ArtifactCard
                      key={item.url}
                      item={item}
                      onOpen={() => setViewing(item.path)}
                      onOpenChat={() => openChat(item.sessionId)}
                      moveLabel={isGame(item) ? 'To Pages' : 'To Games'}
                      onMove={() => toggleSection(item)}
                      onHide={() => setHiddenTo(item, true)}
                    />
                  ))}
                </div>
              </section>
            ))}
        {hiddenItems.length > 0 && (
          <section className="mb-10">
            <button
              data-testid="ArtifactGallery.toggleHidden"
              onClick={() => setShowHidden((v) => !v)}
              className="mb-4 text-[13px] font-medium uppercase tracking-wide text-text-muted hover:text-text-primary transition-colors cursor-pointer"
            >
              {showHidden ? '▾' : '▸'} Hidden{' '}
              <span className="font-mono normal-case">{hiddenItems.length}</span>
            </button>
            {showHidden && (
              <div className="grid gap-5 opacity-70 [grid-template-columns:repeat(auto-fill,minmax(260px,1fr))]">
                {hiddenItems.map((item) => (
                  <ArtifactCard
                    key={item.url}
                    item={item}
                    onOpen={() => setViewing(item.path)}
                    onOpenChat={() => openChat(item.sessionId)}
                    moveLabel="Restore"
                    onMove={() => setHiddenTo(item, false)}
                  />
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  )
}

type Thumb = { status: 'loading' } | { status: 'ready'; src: string } | { status: 'none' }

function ArtifactCard({
  item,
  onOpen,
  onOpenChat,
  moveLabel,
  onMove,
  onHide
}: {
  item: ArtifactGalleryItem
  onOpen: () => void
  onOpenChat: () => void
  moveLabel: string
  onMove: () => void
  /** Absent on cards that are already hidden. */
  onHide?: () => void
}): React.JSX.Element {
  const [thumb, setThumb] = useState<Thumb>({ status: 'loading' })

  useEffect(() => {
    let cancelled = false
    window.api
      ?.getArtifactThumbnail?.(item.path)
      .then(
        (res) =>
          !cancelled && setThumb('src' in res ? { status: 'ready', ...res } : { status: 'none' })
      )
      .catch(() => !cancelled && setThumb({ status: 'none' }))
    return () => {
      cancelled = true
    }
  }, [item.path])

  const project = projectName(item.cwd)

  return (
    <div
      data-testid="ArtifactGallery.card"
      className="group relative rounded-xl border border-border bg-bg-secondary overflow-hidden flex flex-col hover:border-text-muted transition-colors"
    >
      {onHide && (
        <button
          data-testid="ArtifactGallery.hide"
          onClick={onHide}
          title="Hide from this page (stays on claude.ai)"
          className="absolute top-2 right-2 z-10 w-7 h-7 flex items-center justify-center rounded-md bg-black/60 text-white opacity-0 group-hover:opacity-100 hover:bg-error transition cursor-pointer"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" />
          </svg>
        </button>
      )}
      <button
        // The local file is gone, so the published copy on claude.ai is the one to open.
        onClick={item.exists ? onOpen : () => window.open(item.url, '_blank', 'noopener')}
        title={item.exists ? item.path : `The file is gone, opens on claude.ai: ${item.path}`}
        className="relative aspect-[16/10] bg-bg-tertiary overflow-hidden cursor-pointer"
      >
        {thumb.status === 'ready' && (
          <img
            src={thumb.src}
            alt=""
            className="w-full h-full object-cover object-top transition-transform group-hover:scale-[1.02]"
          />
        )}
        {thumb.status === 'loading' && (
          <div className="absolute inset-0 flex items-center justify-center text-[11px] text-text-muted animate-pulse">
            Taking a screenshot…
          </div>
        )}
        {thumb.status === 'none' && (
          <div className="absolute inset-0 flex items-center justify-center text-[11px] text-text-muted">
            No preview
          </div>
        )}
      </button>
      <div className="px-3.5 pt-2.5 pb-3 border-t border-border">
        <div className="text-[14px] text-text-primary truncate" title={item.title}>
          {item.title}
        </div>
        <div className="mt-0.5 text-[12px] text-text-muted truncate">
          {project && `${project} · `}
          {timeAgo(item.publishedAt)}
          {!item.exists && ' · file gone'}
        </div>
        <div className="mt-2 flex items-center gap-1.5">
          {item.sessionId && (
            <button className={BTN} onClick={onOpenChat}>
              Open chat
            </button>
          )}
          {item.exists && (
            <button className={BTN} onClick={() => void window.api?.openPath?.(item.path)}>
              Firefox
            </button>
          )}
          <a className={BTN} href={item.url} target="_blank" rel="noopener noreferrer">
            claude.ai
          </a>
          <button
            data-testid="ArtifactGallery.move"
            className={`${BTN} ml-auto`}
            onClick={onMove}
            title="Move this card to the other section"
          >
            {moveLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
