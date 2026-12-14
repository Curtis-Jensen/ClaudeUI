/**
 * Weekly usage pace log.
 *
 * The Claude desktop app's "Usage pace check" scheduled task appends a row to
 * `~/.claude/usage-log.csv` each time it runs
 * (time,percentUsed,elapsedPct,projected,fiveHourPercent,fiveHourResetsAt)
 * and builds its dashboard from that file. ClaudeUI reads and appends to the SAME
 * file, so a check taken here shows up in that dashboard too, and the other way round.
 * The two five-hour columns are blank on older rows and on accounts with no 5-hour window.
 */

import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { AccountUsage, UsagePaceData, UsagePaceRow } from '../../shared/types'

export const USAGE_PACE_LOG = join(homedir(), '.claude', 'usage-log.csv')
const LEGACY_HEADER = 'time,percentUsed,elapsedPct,projected'
const HEADER = `${LEGACY_HEADER},fiveHourPercent,fiveHourResetsAt`
const WEEK_MS = 7 * 24 * 3_600_000
const FIVE_HOUR_MS = 5 * 3_600_000

/** Pace of one reading: how far through its window, and where the window lands at this rate. */
export function computePace(
  usedPercent: number,
  resetsAtIso: string,
  now: number = Date.now(),
  windowMs: number = WEEK_MS
): UsagePaceRow | null {
  const resetsAt = Date.parse(resetsAtIso)
  if (!Number.isFinite(resetsAt) || !Number.isFinite(usedPercent)) return null
  const elapsed = ((now - (resetsAt - windowMs)) / windowMs) * 100
  // A reading from outside its own window has nothing sensible to project from.
  if (elapsed <= 0 || elapsed > 100) return null
  return {
    time: new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    percentUsed: Math.round(usedPercent * 10) / 10,
    elapsedPct: Math.round(elapsed * 100) / 100,
    projected: Math.round((usedPercent / elapsed) * 100 * 100) / 100
  }
}

export function parseUsageLog(csv: string): UsagePaceRow[] {
  const rows: UsagePaceRow[] = []
  for (const line of csv.split('\n').slice(1)) {
    const [time, used, elapsed, projected, fiveUsed, fiveResetsAt] = line.trim().split(',')
    const row: UsagePaceRow = {
      time,
      percentUsed: Number(used),
      elapsedPct: Number(elapsed),
      projected: Number(projected)
    }
    if (!time || !Number.isFinite(Date.parse(time))) continue
    if (![row.percentUsed, row.elapsedPct, row.projected].every(Number.isFinite)) continue
    // Blank on rows without a 5-hour window; `Number('')` is 0, so test for blank first.
    if (fiveUsed && fiveResetsAt && Number.isFinite(Number(fiveUsed))) {
      if (Number.isFinite(Date.parse(fiveResetsAt))) {
        row.fiveHourPercent = Number(fiveUsed)
        row.fiveHourResetsAt = fiveResetsAt
      }
    }
    rows.push(row)
  }
  return rows
}

/** Rows of the week in progress: a drop in percent used marks the weekly reset. */
export function currentWeek(rows: UsagePaceRow[]): UsagePaceRow[] {
  let start = 0
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].percentUsed < rows[i - 1].percentUsed) start = i
  }
  return rows.slice(start)
}

/**
 * Readings of the open 5-hour window, with pace measured against that window.
 *
 * The newest reading that carries a 5-hour window names it; the poll jitters `resetsAt` by
 * sub-seconds, so windows are matched to the minute. A window that has already reset yields
 * nothing: the next check opens a new one, and an old window's line is not "now".
 */
export function currentFiveHour(rows: UsagePaceRow[], now: number = Date.now()): UsagePaceRow[] {
  const withWindow = rows.filter((r) => r.fiveHourPercent !== undefined && r.fiveHourResetsAt)
  const newest = withWindow.at(-1)
  if (!newest?.fiveHourResetsAt || Date.parse(newest.fiveHourResetsAt) <= now) return []
  const minute = (iso: string): number => Math.round(Date.parse(iso) / 60_000)
  const key = minute(newest.fiveHourResetsAt)
  const out: UsagePaceRow[] = []
  for (const r of withWindow) {
    if (minute(r.fiveHourResetsAt as string) !== key) continue
    // A reading logged before the window's own start has nothing to project from; skip it.
    const pace = computePace(
      r.fiveHourPercent as number,
      r.fiveHourResetsAt as string,
      Date.parse(r.time),
      FIVE_HOUR_MS
    )
    if (pace) out.push({ ...pace, time: r.time })
  }
  return out
}

export async function readUsagePace(
  file: string = USAGE_PACE_LOG,
  now: number = Date.now()
): Promise<UsagePaceData> {
  let csv = ''
  try {
    csv = await readFile(file, 'utf8')
  } catch {
    // no log yet — the first check creates it
  }
  const rows = parseUsageLog(csv)
  return { weekRows: currentWeek(rows), fiveRows: currentFiveHour(rows, now) }
}

/** Take a reading from `usage`, append it to the log and return the refreshed data. */
export async function recordUsagePace(
  usage: AccountUsage,
  file: string = USAGE_PACE_LOG,
  now: number = Date.now()
): Promise<UsagePaceData> {
  if (usage.error) throw new Error(usage.error)
  const week = usage.sevenDay
  if (!week?.resetsAt) throw new Error('No weekly usage window reported for this account')
  const row = computePace(week.usedPercent, week.resetsAt, now)
  if (!row) throw new Error('Could not place this reading inside its weekly window')

  // Both blank when the account reports no 5-hour window or it has no reset time.
  const five = usage.fiveHour
  const fiveCells = five?.resetsAt
    ? `${Math.round(five.usedPercent * 10) / 10},${five.resetsAt}`
    : ','

  let existing = ''
  try {
    existing = await readFile(file, 'utf8')
  } catch {
    await mkdir(dirname(file), { recursive: true })
  }
  // A log started before the five-hour columns existed gets the new header in place, so
  // its older rows read as blank there instead of the new rows sitting under a short header.
  if (existing.startsWith(`${LEGACY_HEADER}\n`)) {
    existing = HEADER + existing.slice(LEGACY_HEADER.length)
    await writeFile(file, existing)
  }
  const prefix = existing === '' ? `${HEADER}\n` : existing.endsWith('\n') ? '' : '\n'
  await appendFile(
    file,
    `${prefix}${row.time},${row.percentUsed},${row.elapsedPct},${row.projected},${fiveCells}\n`
  )
  return readUsagePace(file, now)
}
