import { describe, expect, it } from 'vitest'
import { nextFinishAt } from '../VideoEditCard'

const T0 = 1_800_000_000_000

describe('nextFinishAt', () => {
  it('starts from the first estimate', () => {
    expect(nextFinishAt(null, 120, T0)).toEqual({ finishAt: T0 + 120_000, movedAt: T0 })
  })

  it('keeps counting down when the estimate creeps up a little', () => {
    const first = nextFinishAt(null, 120, T0)
    // 10s later the honest estimate is 115s, but the countdown shows 110s: keep it.
    expect(nextFinishAt(first, 115, T0 + 10_000)).toBe(first)
  })

  it('moves earlier as soon as the edit is ahead', () => {
    const first = nextFinishAt(null, 120, T0)
    expect(nextFinishAt(first, 60, T0 + 10_000).finishAt).toBe(T0 + 70_000)
  })

  it('moves later only when far short, and not more than once per 15s', () => {
    const first = nextFinishAt(null, 60, T0)
    expect(nextFinishAt(first, 200, T0 + 5_000)).toBe(first)
    expect(nextFinishAt(first, 200, T0 + 20_000).finishAt).toBe(T0 + 220_000)
  })
})
