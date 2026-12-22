/**
 * SentFileImages — the images a `SendUserFile` call delivered, shown in the
 * thread right under its note row.
 *
 * Without this the only place a delivered photo appeared was the collapsed
 * Files widget (expand it, then open the row), so a call that asked for
 * `display: 'render'` read as "Sent 3 files" and nothing to look at. Each image
 * goes through `MarkdownImage`, which already fetches local paths over the
 * guarded `getSentFilePreview` bridge and opens the shared viewer on click.
 *
 * Shown for image files unless the call asked for `display: 'attach'`, and
 * only once the call succeeded (a failed call's paths were refused by cli.js).
 */

import { useActiveSession } from '../../stores/session-store'
import { MarkdownImage } from './MarkdownImage'
import { isImagePath } from '../../../../shared/file-mime'
import { resolveSentFilePath } from '../../../../shared/sent-file-path'

/** The image paths a SendUserFile input asks to show inline, resolved against `cwd`. */
export function sentImagePaths(input: Record<string, unknown> | undefined, cwd: string): string[] {
  if (!input || input.display === 'attach') return []
  const raw = input.files
  return (Array.isArray(raw) ? raw : [raw])
    .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    .map((p) => resolveSentFilePath(cwd, p))
    .filter(isImagePath)
}

export function SentFileImages({
  input
}: {
  input: Record<string, unknown> | undefined
}): React.JSX.Element | null {
  const cwd = useActiveSession((s) => s.cwd) ?? ''
  const paths = sentImagePaths(input, cwd)
  if (paths.length === 0) return null
  return (
    <div data-testid="SentFileImages" className="flex flex-wrap gap-2 px-2 pt-1">
      {paths.map((p) => (
        <MarkdownImage key={p} src={p} />
      ))}
    </div>
  )
}
