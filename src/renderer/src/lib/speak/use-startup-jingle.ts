import { useEffect } from 'react'
import { playStartupJingle } from './sfx'

/** Plays the startup jingle each time the app opens. */
export function useStartupJingle(): void {
  useEffect(() => {
    playStartupJingle()
  }, [])
}
