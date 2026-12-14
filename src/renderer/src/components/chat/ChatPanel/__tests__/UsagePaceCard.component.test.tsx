import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { UsagePaceCardView, fiveHourVerdict, paceVerdict } from '../UsagePaceCard'
import type { UsagePaceRow } from '../../../../../../shared/types'

const row = (over: Partial<UsagePaceRow> = {}): UsagePaceRow => ({
  time: '2026-11-03T15:15:25Z',
  percentUsed: 10,
  elapsedPct: 16.2,
  projected: 61.6,
  ...over
})

describe('paceVerdict', () => {
  it('is good under pace, warns near it, flags over pace', () => {
    expect(paceVerdict(row()).tone).toBe('good')
    expect(paceVerdict(row({ projected: 95 })).tone).toBe('warn')
    expect(paceVerdict(row({ projected: 120, elapsedPct: 50 })).tone).toBe('over')
  })

  it('early in the week a small amount used is not flagged, a large one still is', () => {
    const early = { elapsedPct: 5, projected: 160 }
    expect(paceVerdict(row({ ...early, percentUsed: 8 })).tone).toBe('good')
    expect(paceVerdict(row({ ...early, percentUsed: 30, projected: 600 })).tone).toBe('over')
  })

  it('late in the week only flags a clear overrun', () => {
    expect(paceVerdict(row({ projected: 102, elapsedPct: 95 })).tone).toBe('warn')
    expect(paceVerdict(row({ projected: 110, elapsedPct: 95 })).tone).toBe('over')
  })
})

describe('fiveHourVerdict', () => {
  it('ignores a small amount used in the first tenth of the window, not a large one', () => {
    const early = { elapsedPct: 4, projected: 150 }
    expect(fiveHourVerdict(row({ ...early, percentUsed: 6 })).tone).toBe('good')
    expect(fiveHourVerdict(row({ ...early, percentUsed: 30, projected: 750 })).tone).toBe('over')
  })

  it('flags a pace that hits the limit before the window resets', () => {
    expect(fiveHourVerdict(row({ elapsedPct: 40, projected: 90 })).tone).toBe('warn')
    expect(fiveHourVerdict(row({ elapsedPct: 40, projected: 130 })).tone).toBe('over')
    expect(fiveHourVerdict(row({ elapsedPct: 40, projected: 60 })).tone).toBe('good')
  })
})

describe('UsagePaceCardView', () => {
  const base = { checking: false, error: null }

  it('shows stats, chart and verdict for the latest reading', () => {
    render(<UsagePaceCardView {...base} rows={[row({ percentUsed: 4, elapsedPct: 5 }), row()]} />)
    expect(screen.getByText('10%')).toBeTruthy()
    expect(screen.getByTestId('UsagePaceCard.chart')).toBeTruthy()
    expect(screen.getAllByTestId('UsagePaceCard.day')).toHaveLength(7)
    expect(screen.getByTestId('UsagePaceCard.verdict').textContent).toMatch(/Under pace/)
  })

  it('overlays the 5-hour window on the weekly chart instead of drawing a second one', () => {
    const five = [
      row({ percentUsed: 20, elapsedPct: 20, projected: 100 }),
      row({ percentUsed: 52, elapsedPct: 30, projected: 173 })
    ]
    render(<UsagePaceCardView {...base} rows={[row(), row()]} fiveRows={five} />)
    const chart = screen.getByTestId('UsagePaceCard.chart')
    expect(screen.getAllByTestId('UsagePaceCard.chart')).toHaveLength(1)
    // both series, and both projections, live inside the one svg
    expect(chart.contains(screen.getByTestId('UsagePaceCard.line'))).toBe(true)
    expect(chart.contains(screen.getByTestId('UsagePaceCard.fiveLine'))).toBe(true)
    expect(chart.contains(screen.getByTestId('UsagePaceCard.fiveProjection'))).toBe(true)
    // the day labels stay the weekly line's only
    expect(screen.getAllByTestId('UsagePaceCard.day')).toHaveLength(7)
    expect(screen.getByTestId('UsagePaceCard.fiveLegend')).toBeTruthy()
    expect(screen.getByTestId('UsagePaceCard.fiveStats').textContent).toMatch(/52%/)
    expect(screen.getByTestId('UsagePaceCard.fiveVerdict').textContent).toMatch(
      /hit the 5-hour limit/
    )
  })

  it('draws only the weekly lines when there is no 5-hour reading yet', () => {
    render(<UsagePaceCardView {...base} rows={[row(), row()]} />)
    expect(screen.getByTestId('UsagePaceCard.line')).toBeTruthy()
    expect(screen.queryByTestId('UsagePaceCard.fiveLine')).toBeNull()
    expect(screen.queryByTestId('UsagePaceCard.fiveLegend')).toBeNull()
    expect(screen.queryByTestId('UsagePaceCard.fiveStats')).toBeNull()
  })

  it('shows an empty state when there are no readings', () => {
    render(<UsagePaceCardView {...base} rows={[]} />)
    expect(screen.getByText(/No readings yet this week/)).toBeTruthy()
    expect(screen.queryByTestId('UsagePaceCard.chart')).toBeNull()
  })

  it('has no check button and shows a status while checking', () => {
    const { rerender } = render(<UsagePaceCardView {...base} rows={[]} />)
    expect(screen.queryByTestId('UsagePaceCard.check')).toBeNull()
    expect(screen.queryByTestId('UsagePaceCard.checking')).toBeNull()
    rerender(<UsagePaceCardView {...base} checking rows={[]} />)
    expect(screen.getByTestId('UsagePaceCard.checking')).toBeTruthy()
  })

  it('shows a failed check instead of hiding it', () => {
    render(<UsagePaceCardView {...base} rows={[row()]} error="No weekly usage window" />)
    expect(screen.getByTestId('UsagePaceCard.error').textContent).toBe('No weekly usage window')
  })
})
