import { useMemo } from 'react'

/**
 * A negative `animation-delay` that lines a looping CSS animation up with the page's clock, so
 * every element running it pulses in unison however late it started. Taken again each time `on`
 * turns true, since that is when the animation (re)starts.
 */
export function useClockPhase(on: boolean, cycleS: number): string {
  return useMemo(
    () => `-${((performance.now() / 1000) % cycleS).toFixed(3)}s`,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [on, cycleS]
  )
}
