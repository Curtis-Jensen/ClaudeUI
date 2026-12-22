/**
 * The session wake's user settings (ADR-104 §6): whether a session's message may reopen a
 * closed session it started (or one in its same-work group, or its hand-off predecessors'), and how many wakes one sender
 * gets per day. Shared so the settings page and the host read the same defaults and bounds.
 */

/** Wakes one sending session gets per local day when the user has not set a number. */
export const DEFAULT_WAKE_DAILY_CAP = 10

/** The most the setting accepts: a wake is a paid turn on a cold cache, so the cap stays a cap. */
export const MAX_WAKE_DAILY_CAP = 50

/** Is waking on? Absent means on; only an explicit `false` turns it off. */
export function sessionWakeEnabled(settings: { sessionWake?: unknown }): boolean {
  return settings.sessionWake !== false
}

/** The daily cap in force: a whole number from 0 to {@link MAX_WAKE_DAILY_CAP}; anything else is the default. */
export function normalizeWakeDailyCap(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return DEFAULT_WAKE_DAILY_CAP
  return Math.min(Math.trunc(raw), MAX_WAKE_DAILY_CAP)
}

/** Local midnight of the day `now` falls in: where a day's wake count starts. */
export function wakeDayStart(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}
