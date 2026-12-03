const KEPT_LINES = 40
const kept: string[] = []

/** Logs a read-aloud decision to the console and keeps the latest ones for a repair thread to read. */
export function speakLog(what: string, details: Record<string, unknown> = {}): void {
  console.info(`[speak] ${what}`, details)
  kept.push(`${new Date().toISOString()} ${what} ${JSON.stringify(details)}`)
  if (kept.length > KEPT_LINES) kept.shift()
}

export function recentSpeakLog(): string[] {
  return [...kept]
}
