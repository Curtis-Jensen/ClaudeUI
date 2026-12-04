/**
 * MarkdownImage — the `img` renderer for chat markdown.
 *
 * The model writes `![alt](/abs/path/shot.png)` (or a `file://` URL) to show a
 * local image in the thread. The renderer's CSP only allows `'self'` and
 * `data:` images, so a local path is fetched through the same
 * `getSentFilePreview` bridge the Sent files widget uses (main validates the
 * path, the image-extension allowlist and the size cap). `data:image/` sources
 * render as they are. Anything else (a remote URL, a relative path) stays a
 * plain link, since the page could not load it anyway.
 *
 * Clicking the image opens it in the shared full-screen viewer.
 */

import { useEffect, useState } from 'react'
import { useSessionStore } from '../../stores/session-store'
import { ImageViewerOverlay } from '../shared/ImageViewer'
import { fileBasename, isImagePath } from '../../../../shared/file-mime'

type ImageState =
  { status: 'loading' } | { status: 'ready'; src: string } | { status: 'error'; error: string }

/** The local absolute path an image source points at, or null when it is not one. */
export function localImagePath(src: string): string | null {
  let path = src
  if (/^file:\/\//i.test(src)) {
    try {
      path = decodeURIComponent(new URL(src).pathname)
    } catch {
      return null
    }
    // file:///C:/x.png → /C:/x.png
    if (/^\/[a-zA-Z]:\//.test(path)) path = path.slice(1)
  }
  const isAbsolute = path.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(path)
  return isAbsolute && isImagePath(path) ? path : null
}

export function MarkdownImage({ src, alt }: { src?: string; alt?: string }): React.JSX.Element {
  const sessionKey = useSessionStore((s) => s.activeSessionId)
  const localPath = src ? localImagePath(src) : null
  const inline = src && /^data:image\//i.test(src) ? src : null
  const [state, setState] = useState<ImageState>(() =>
    inline ? { status: 'ready', src: inline } : { status: 'loading' }
  )
  const [viewing, setViewing] = useState(false)

  useEffect(() => {
    if (inline) {
      setState({ status: 'ready', src: inline })
      return
    }
    const fetchPreview = window.api?.getSentFilePreview
    if (!localPath || !fetchPreview) return
    let cancelled = false
    setState({ status: 'loading' })
    fetchPreview(sessionKey ?? '', localPath)
      .then((res) => {
        if (cancelled) return
        setState('src' in res ? { status: 'ready', src: res.src } : { status: 'error', ...res })
      })
      .catch((e: unknown) => {
        if (!cancelled)
          setState({ status: 'error', error: e instanceof Error ? e.message : String(e) })
      })
    return () => {
      cancelled = true
    }
  }, [inline, localPath, sessionKey])

  const label = alt || (localPath ? fileBasename(localPath) : src) || 'image'

  if (!inline && (!localPath || typeof window.api?.getSentFilePreview !== 'function')) {
    return (
      <a href={src} className="text-accent hover:underline" target="_blank" rel="noreferrer">
        {label}
      </a>
    )
  }

  if (state.status === 'error') {
    return (
      <span data-testid="MarkdownImage.error" className="text-[11px] text-error">
        Could not show {label}: {state.error}
      </span>
    )
  }

  if (state.status === 'loading') {
    return (
      <span
        data-testid="MarkdownImage.loading"
        className="inline-block w-[160px] h-[100px] rounded border border-border bg-bg-secondary align-middle"
      />
    )
  }

  return (
    <>
      <img
        data-testid="MarkdownImage"
        src={state.src}
        alt={label}
        title={localPath ?? undefined}
        onClick={() => setViewing(true)}
        className="inline-block max-h-[360px] max-w-full my-1 rounded-md border border-border object-contain cursor-zoom-in align-middle"
      />
      {viewing && (
        <ImageViewerOverlay
          tabs={[
            { id: 'markdownImage', label: 'Image', images: [{ src: state.src, fileName: label }] }
          ]}
          initialIndex={0}
          onClose={() => setViewing(false)}
        />
      )}
    </>
  )
}
