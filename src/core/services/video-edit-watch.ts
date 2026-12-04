/**
 * Progress of a video edit run through `~/Tools/video/vedit` (an ffmpeg wrapper).
 *
 * vedit writes two files into `~/.claude/video-progress/`:
 *   job.meta      label=, duration_us=, started=, status=running|done|failed
 *   job.progress  ffmpeg's `-progress` output: key=value blocks appended every half second
 *
 * Each status request reads them fresh; there is no loop to keep alive.
 */

import { readFile, stat } from 'fs/promises'
import { homedir } from 'os'
import { join } from 'path'
import type { VideoEditStatus } from '../../shared/types'

/** How long a finished edit stays on screen. */
const SHOW_FINISHED_MS = 15_000
/** A running edit that has written nothing for this long was killed, so it is hidden. */
const STALE_MS = 30_000

const progressDir = (): string => join(homedir(), '.claude', 'video-progress')

/** Last value of each key: ffmpeg appends a new block per update. */
export function parseKeyValues(text: string): Record<string, string> {
  const values: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const at = line.indexOf('=')
    if (at > 0) values[line.slice(0, at)] = line.slice(at + 1).trim()
  }
  return values
}

export function buildVideoEditStatus(
  metaText: string,
  progressText: string,
  lastWriteMs: number,
  now: number
): VideoEditStatus | null {
  const meta = parseKeyValues(metaText)
  const phase = meta.status
  if (phase !== 'running' && phase !== 'done' && phase !== 'failed') return null

  const label = meta.label || 'Video edit'
  const startedAt = (Number(meta.started) || 0) * 1000

  if (phase !== 'running') {
    if (now - lastWriteMs > SHOW_FINISHED_MS) return null
    return {
      label,
      phase,
      percent: phase === 'done' ? 100 : 0,
      secondsLeft: null,
      startedAt,
      finishedAt: lastWriteMs
    }
  }

  if (now - lastWriteMs > STALE_MS) return null

  const progress = parseKeyValues(progressText)
  const durationUs = Number(meta.duration_us) || 0
  const doneUs = Number(progress.out_time_us) || 0
  const speed = parseFloat(progress.speed ?? '')
  // Held at 99 until vedit marks the job done, so a full bar always means finished.
  const percent = durationUs > 0 ? Math.min(99, Math.max(0, (doneUs / durationUs) * 100)) : 0
  const secondsLeft =
    durationUs > 0 && speed > 0 ? Math.max(0, (durationUs - doneUs) / 1_000_000 / speed) : null

  return { label, phase, percent: Math.floor(percent), secondsLeft, startedAt }
}

export async function getVideoEditStatus(): Promise<VideoEditStatus | null> {
  const metaPath = join(progressDir(), 'job.meta')
  const progressPath = join(progressDir(), 'job.progress')
  try {
    const [metaText, metaStat] = await Promise.all([readFile(metaPath, 'utf8'), stat(metaPath)])
    const [progressText, progressStat] = await Promise.all([
      readFile(progressPath, 'utf8').catch(() => ''),
      stat(progressPath).catch(() => metaStat)
    ])
    const lastWriteMs = Math.max(metaStat.mtimeMs, progressStat.mtimeMs)
    return buildVideoEditStatus(metaText, progressText, lastWriteMs, Date.now())
  } catch {
    return null
  }
}
