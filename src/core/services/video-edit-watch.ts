/**
 * Progress of a video edit run through `~/Tools/video/vedit` (an ffmpeg wrapper).
 *
 * vedit writes two files into `~/.claude/video-progress/`:
 *   job.meta      label=, duration_us=, started=, status=running|done|failed
 *   job.progress  ffmpeg's `-progress` output: key=value blocks appended every half second
 *
 * A render made of several vedit steps is grouped by `~/Tools/video/vjob`, which writes
 *   overall.meta  label=, total_us=, done_us=, started=, status=running|done|failed
 * Each finished step adds its length to done_us. While overall.meta is running (or just
 * finished) the card shows the whole job, not the step.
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
/** A whole job can sit between ffmpeg steps (transcribing, planning cuts) for a while. */
const JOB_STALE_MS = 20 * 60_000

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

/**
 * The whole vjob: finished steps plus the running step's progress. Time left comes from
 * the job's own pace (wall clock per percent), so it covers the gaps between steps too.
 */
export function buildVideoJobStatus(
  jobText: string,
  stepMetaText: string,
  stepProgressText: string,
  lastWriteMs: number,
  now: number
): VideoEditStatus | null {
  const job = parseKeyValues(jobText)
  const phase = job.status
  if (phase !== 'running' && phase !== 'done' && phase !== 'failed') return null

  const label = job.label || 'Video edit'
  const startedAt = (Number(job.started) || 0) * 1000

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

  if (now - lastWriteMs > JOB_STALE_MS) return null

  // Only a step that is still running adds partial progress; a finished one is in done_us.
  const step = parseKeyValues(stepMetaText)
  const isStepRunning = step.status === 'running' && (Number(step.started) || 0) * 1000 >= startedAt
  const stepDoneUs = isStepRunning ? Number(parseKeyValues(stepProgressText).out_time_us) || 0 : 0

  const totalUs = Number(job.total_us) || 0
  const doneUs = (Number(job.done_us) || 0) + stepDoneUs
  const fraction = totalUs > 0 ? Math.min(0.99, Math.max(0, doneUs / totalUs)) : 0
  const elapsedSeconds = Math.max(0, (now - startedAt) / 1000)
  // Too early to judge the pace below 1%.
  const secondsLeft = fraction >= 0.01 ? (elapsedSeconds * (1 - fraction)) / fraction : null

  return { label, phase, percent: Math.floor(fraction * 100), secondsLeft, startedAt }
}

export async function getVideoEditStatus(): Promise<VideoEditStatus | null> {
  const metaPath = join(progressDir(), 'job.meta')
  const progressPath = join(progressDir(), 'job.progress')
  const jobPath = join(progressDir(), 'overall.meta')

  const jobText = await readFile(jobPath, 'utf8').catch(() => null)
  if (jobText !== null) {
    const writes = await Promise.all(
      [jobPath, metaPath, progressPath].map((path) =>
        stat(path)
          .then((s) => s.mtimeMs)
          .catch(() => 0)
      )
    )
    const [stepMetaText, stepProgressText] = await Promise.all([
      readFile(metaPath, 'utf8').catch(() => ''),
      readFile(progressPath, 'utf8').catch(() => '')
    ])
    // A finished job is timed by its own file; a running one by the latest write of any file.
    const isJobRunning = parseKeyValues(jobText).status === 'running'
    const lastWriteMs = isJobRunning ? Math.max(...writes) : writes[0]
    const status = buildVideoJobStatus(
      jobText,
      stepMetaText,
      stepProgressText,
      lastWriteMs,
      Date.now()
    )
    // An old finished (or abandoned) job falls through, so a lone vedit run after it still shows.
    if (status !== null) return status
  }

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
