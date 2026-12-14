import { useEffect, useState } from 'react'
import type { UsagePaceData, UsagePaceRow } from '../../../../../shared/types'

export interface UsagePaceCardViewProps {
  rows: UsagePaceRow[]
  /** The open 5-hour window's readings, drawn as a second chart under the weekly one. */
  fiveRows?: UsagePaceRow[]
  checking: boolean
  error: string | null
}

const W = 720
const H = 280
const PAD = { l: 32, r: 10, t: 10, b: 24 }
const WEEK_MS = 7 * 24 * 3_600_000

const EARLY_WEEK_PCT = 15
const EARLY_WEEK_MIN_USED = 25
const EARLY_WINDOW_PCT = 10
const EARLY_WINDOW_MIN_USED = 25

type Tone = 'good' | 'warn' | 'over'

/** Verdict on the latest reading, in the wording of the scheduled pace check. */
export function paceVerdict(latest: UsagePaceRow): { tone: Tone; text: string } {
  const used = Math.round(latest.percentUsed)
  const elapsed = Math.round(latest.elapsedPct)
  // Early in the week a little usage projects to a huge number; only believe it once real.
  const tooEarly = latest.elapsedPct < EARLY_WEEK_PCT && latest.percentUsed < EARLY_WEEK_MIN_USED
  if (tooEarly) {
    return { tone: 'good', text: `Early in the week: ${used}% used at ${elapsed}% of the week.` }
  }
  if (latest.projected > 100 && latest.elapsedPct < 90) {
    return {
      tone: 'over',
      text: `On pace to hit the weekly limit: ${used}% used at ${elapsed}% of the week. Ease off.`
    }
  }
  if (latest.projected > 105 && latest.elapsedPct >= 90) {
    return { tone: 'over', text: `Likely to run out before the reset: ${used}% used.` }
  }
  if (latest.projected > 85) {
    return { tone: 'warn', text: `Close to pace: ${used}% used at ${elapsed}% of the week.` }
  }
  return { tone: 'good', text: `Under pace: ${used}% used at ${elapsed}% of the week.` }
}

/** The same verdict for the 5-hour window, whose "early" stretch is its first tenth. */
export function fiveHourVerdict(latest: UsagePaceRow): { tone: Tone; text: string } {
  const used = Math.round(latest.percentUsed)
  const elapsed = Math.round(latest.elapsedPct)
  const tooEarly =
    latest.elapsedPct < EARLY_WINDOW_PCT && latest.percentUsed < EARLY_WINDOW_MIN_USED
  if (tooEarly) {
    return { tone: 'good', text: `Early in the window: ${used}% used at ${elapsed}% of it.` }
  }
  if (latest.projected > 100 && latest.elapsedPct < 90) {
    return {
      tone: 'over',
      text: `On pace to hit the 5-hour limit: ${used}% used at ${elapsed}% of the window. Slow down.`
    }
  }
  if (latest.projected > 105 && latest.elapsedPct >= 90) {
    return { tone: 'over', text: `Likely to hit the 5-hour limit before it resets: ${used}% used.` }
  }
  if (latest.projected > 85) {
    return { tone: 'warn', text: `Close to pace: ${used}% used at ${elapsed}% of the window.` }
  }
  return { tone: 'good', text: `Under pace: ${used}% used at ${elapsed}% of the window.` }
}

const TONE_CLASS: Record<Tone, string> = {
  good: 'text-green-400',
  warn: 'text-yellow-400',
  over: 'text-red-400'
}

function formatChecked(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit'
  })
}

/**
 * The projected line: from the latest reading to the end of the window (or the 100% ceiling,
 * whichever comes first) at the rate used so far. Null when there is no rate to extend.
 */
export function projectionEnd(
  latest: UsagePaceRow
): { elapsedPct: number; percent: number } | null {
  if (latest.elapsedPct <= 0 || latest.elapsedPct >= 100 || latest.percentUsed <= 0) return null
  if (latest.projected <= 100) return { elapsedPct: 100, percent: latest.projected }
  return { elapsedPct: (100 * 100) / latest.projected, percent: 100 }
}

/** A vertical guide on the chart and the label under it, both as a percent of the window. */
interface ChartSlot {
  label: string
  linePct: number
  labelPct: number
}

/** Seven day slots of the week the reading belongs to, with weekday names in local time. */
export function weekDays(latest: UsagePaceRow): Array<{ label: string; startPct: number }> {
  const weekStart = Date.parse(latest.time) - (latest.elapsedPct / 100) * WEEK_MS
  return Array.from({ length: 7 }, (_, i) => ({
    label: new Date(weekStart + (i * WEEK_MS) / 7 + WEEK_MS / 14).toLocaleDateString(undefined, {
      weekday: 'short'
    }),
    startPct: (i * 100) / 7
  }))
}

interface PaceChartProps {
  rows: UsagePaceRow[]
  tone: Tone
  /** The open 5-hour window, drawn over the weekly line on the same 0-100 axes. */
  fiveRows?: UsagePaceRow[]
}

/** The 5-hour overlay's own colour, apart from the weekly line's blue and the tone colours. */
const FIVE_HOUR_CLASS = 'text-fuchsia-400'

/** A readings line, its projection to the end of its window, and a dot on the latest reading. */
function PaceSeries({
  rows,
  className,
  projectionClass,
  testIds,
  x,
  y
}: {
  rows: UsagePaceRow[]
  className: string
  projectionClass: string
  testIds: { projection: string; line: string }
  x: (pct: number) => number
  y: (pct: number) => number
}): React.JSX.Element | null {
  const latest = rows.at(-1)
  if (!latest) return null
  const end = projectionEnd(latest)
  return (
    <>
      {end && (
        <line
          data-testid={testIds.projection}
          x1={x(latest.elapsedPct)}
          y1={y(latest.percentUsed)}
          x2={x(end.elapsedPct)}
          y2={y(end.percent)}
          stroke="currentColor"
          strokeWidth="2.5"
          strokeDasharray="2 4"
          strokeLinecap="round"
          className={projectionClass}
        />
      )}
      {rows.length > 1 && (
        <polyline
          data-testid={testIds.line}
          points={rows.map((r) => `${x(r.elapsedPct)},${y(r.percentUsed)}`).join(' ')}
          fill="none"
          strokeWidth="2.5"
          strokeLinejoin="round"
          className={className}
          stroke="currentColor"
        />
      )}
      <circle
        cx={x(latest.elapsedPct)}
        cy={y(latest.percentUsed)}
        r="5"
        className={className}
        fill="currentColor"
      />
    </>
  )
}

/**
 * Percent used against time elapsed, with an even-pace line and the projection to the end.
 *
 * The 5-hour window is overlaid rather than charted apart: both series are "percent of the
 * limit" against "share of the window elapsed", so the one even-pace diagonal is the target
 * for each. The day labels belong to the weekly line only.
 */
function PaceChart({ rows, tone, fiveRows = [] }: PaceChartProps): React.JSX.Element {
  const latest = rows[rows.length - 1]
  const slots: ChartSlot[] = weekDays(latest).map((d) => ({
    label: d.label,
    linePct: d.startPct,
    labelPct: d.startPct + 100 / 14
  }))
  const x = (pct: number): number => PAD.l + ((W - PAD.l - PAD.r) * pct) / 100
  const y = (pct: number): number => H - PAD.b - ((H - PAD.t - PAD.b) * Math.min(pct, 100)) / 100

  return (
    <svg
      data-testid="UsagePaceCard.chart"
      viewBox={`0 0 ${W} ${H}`}
      className="w-full h-auto min-h-[200px]"
      role="img"
      aria-label="Usage so far this week and in the current 5-hour window against an even pace"
    >
      {slots.map((s) => (
        <g key={s.linePct} className="text-text-muted" data-testid="UsagePaceCard.day">
          <line
            x1={x(s.linePct)}
            x2={x(s.linePct)}
            y1={PAD.t}
            y2={H - PAD.b}
            stroke="currentColor"
            strokeOpacity="0.18"
          />
          <text x={x(s.labelPct)} y={H - 7} textAnchor="middle" fontSize="11" fill="currentColor">
            {s.label}
          </text>
        </g>
      ))}
      {[0, 50, 100].map((t) => (
        <g key={t} className="text-text-muted">
          <line
            x1={PAD.l}
            x2={W - PAD.r}
            y1={y(t)}
            y2={y(t)}
            stroke="currentColor"
            strokeOpacity="0.18"
          />
          <text x={PAD.l - 4} y={y(t) + 3} textAnchor="end" fontSize="11" fill="currentColor">
            {t}
          </text>
        </g>
      ))}
      <line
        x1={x(0)}
        y1={y(0)}
        x2={x(100)}
        y2={y(100)}
        stroke="currentColor"
        strokeDasharray="4 3"
        className="text-text-muted"
        strokeOpacity="0.7"
      />
      <PaceSeries
        rows={rows}
        className="text-accent"
        projectionClass={TONE_CLASS[tone]}
        testIds={{ projection: 'UsagePaceCard.projection', line: 'UsagePaceCard.line' }}
        x={x}
        y={y}
      />
      <PaceSeries
        rows={fiveRows}
        className={FIVE_HOUR_CLASS}
        projectionClass={FIVE_HOUR_CLASS}
        testIds={{ projection: 'UsagePaceCard.fiveProjection', line: 'UsagePaceCard.fiveLine' }}
        x={x}
        y={y}
      />
    </svg>
  )
}

function Legend({ checked, five }: { checked?: string; five: boolean }): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-text-muted">
      <span className="flex items-center gap-1.5">
        <i className="inline-block w-3.5 border-t-2 border-accent" /> Used
      </span>
      {five && (
        <span data-testid="UsagePaceCard.fiveLegend" className="flex items-center gap-1.5">
          <i className="inline-block w-3.5 border-t-2 border-fuchsia-400" /> 5-hour window
        </span>
      )}
      <span className="flex items-center gap-1.5">
        <i className="inline-block w-3.5 border-t-2 border-dashed border-text-muted" /> Even pace
      </span>
      <span className="flex items-center gap-1.5">
        <i className="inline-block w-3.5 border-t-2 border-dotted border-text-muted" /> Projected
      </span>
      {checked && <span className="ml-auto">Checked {formatChecked(checked)}</span>}
    </div>
  )
}

export function UsagePaceCardView({
  rows,
  fiveRows = [],
  checking,
  error
}: UsagePaceCardViewProps): React.JSX.Element {
  const latest = rows.at(-1)
  const verdict = latest ? paceVerdict(latest) : null
  const fiveLatest = fiveRows.at(-1)
  const fiveVerdict = fiveLatest ? fiveHourVerdict(fiveLatest) : null
  // The 5-hour line, stats and verdict only matter when it is over pace.
  const showFive = fiveVerdict?.tone === 'over'
  const shownFiveRows = showFive ? fiveRows : []

  return (
    <div
      data-testid="UsagePaceCard"
      className="w-full max-w-[760px] rounded-xl border border-border bg-bg-tertiary/60 p-6 flex flex-col gap-4"
    >
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-medium text-text-secondary">Weekly usage pace</span>
        {checking && (
          <span data-testid="UsagePaceCard.checking" className="text-[12px] text-text-muted">
            Checking…
          </span>
        )}
      </div>

      {latest && verdict ? (
        <>
          <div className="grid grid-cols-3 gap-2">
            <Stat label="Used" value={`${Math.round(latest.percentUsed)}%`} />
            <Stat label="Week elapsed" value={`${Math.round(latest.elapsedPct)}%`} />
            <Stat
              label="Projected"
              value={`${Math.round(latest.projected)}%`}
              className={TONE_CLASS[verdict.tone]}
            />
          </div>

          {showFive && fiveLatest && fiveVerdict && (
            <div data-testid="UsagePaceCard.fiveStats" className="grid grid-cols-3 gap-2">
              <Stat
                label="5-hour used"
                value={`${Math.round(fiveLatest.percentUsed)}%`}
                className={FIVE_HOUR_CLASS}
              />
              <Stat
                label="5-hour window elapsed"
                value={`${Math.round(fiveLatest.elapsedPct)}%`}
                className={FIVE_HOUR_CLASS}
              />
              <Stat
                label="5-hour projected"
                value={`${Math.round(fiveLatest.projected)}%`}
                className={TONE_CLASS[fiveVerdict.tone]}
              />
            </div>
          )}

          <PaceChart rows={rows} tone={verdict.tone} fiveRows={shownFiveRows} />
          <Legend checked={latest.time} five={shownFiveRows.length > 0} />
          <p
            data-testid="UsagePaceCard.verdict"
            className={`text-[12px] ${TONE_CLASS[verdict.tone]}`}
          >
            {verdict.text}
          </p>
          {showFive && fiveVerdict && (
            <p
              data-testid="UsagePaceCard.fiveVerdict"
              className={`text-[12px] ${TONE_CLASS[fiveVerdict.tone]}`}
            >
              {fiveVerdict.text}
            </p>
          )}
        </>
      ) : (
        <p className="text-[12px] text-text-muted">No readings yet this week.</p>
      )}

      {error && (
        <p data-testid="UsagePaceCard.error" className="text-[12px] text-red-400">
          {error}
        </p>
      )}
    </div>
  )
}

function Stat({
  label,
  value,
  className = ''
}: {
  label: string
  value: string
  className?: string
}): React.JSX.Element {
  return (
    <div className="rounded-lg bg-bg-primary/50 px-2.5 py-2">
      <div className={`text-[20px] font-mono tabular-nums ${className}`}>{value}</div>
      <div className="text-[11px] text-text-muted">{label}</div>
    </div>
  )
}

/** A reading is taken when a new thread opens; reopening within this window just re-reads the log. */
const CHECK_COOLDOWN_MS = 60_000
let lastCheckAt = 0
/**
 * The check being taken right now. A second mount (StrictMode's remount, or a quick thread
 * switch) joins it instead of reading the log, which would still be one reading behind.
 */
let inFlightCheck: Promise<UsagePaceData> | null = null

export function UsagePaceCard(): React.JSX.Element {
  const [rows, setRows] = useState<UsagePaceRow[]>([])
  const [fiveRows, setFiveRows] = useState<UsagePaceRow[]>([])
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const show = (d: UsagePaceData): void => {
      setRows(d.weekRows)
      // A host older than the five-hour columns answers without this field.
      setFiveRows(d.fiveRows ?? [])
    }
    const due = !inFlightCheck && Date.now() - lastCheckAt > CHECK_COOLDOWN_MS
    if (due) {
      lastCheckAt = Date.now()
      const check = window.api.checkUsagePace()
      inFlightCheck = check
      const release = (): void => {
        if (inFlightCheck === check) inFlightCheck = null
      }
      check.then(release, release)
    }
    const waiting = inFlightCheck
    setChecking(waiting !== null)
    const load: Promise<UsagePaceData> = waiting ?? window.api.getUsagePace()
    load
      .then((d: UsagePaceData) => {
        if (!cancelled) show(d)
      })
      .catch(async (err: unknown) => {
        if (cancelled) return
        if (waiting) setError(err instanceof Error ? err.message : String(err))
        // a failed check still shows whatever the log already holds
        try {
          const d = await window.api.getUsagePace()
          if (!cancelled) show(d)
        } catch {
          // the log is optional; the card falls back to its empty state
        }
      })
      .finally(() => {
        if (!cancelled) setChecking(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  return <UsagePaceCardView rows={rows} fiveRows={fiveRows} checking={checking} error={error} />
}
