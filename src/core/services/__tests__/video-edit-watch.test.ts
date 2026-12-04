import { describe, expect, it } from 'vitest'
import { buildVideoEditStatus } from '../video-edit-watch'

const NOW = 1_800_000_000_000
const meta = (status: string): string =>
  `label=Trimming intro\nduration_us=40000000\nstarted=${NOW / 1000 - 10}\nstatus=${status}\n`
const progress =
  'out_time_us=5000000\nspeed=1.0x\nprogress=continue\nout_time_us=20000000\nspeed=2.0x\nprogress=continue\n'

describe('buildVideoEditStatus', () => {
  it('reads the latest ffmpeg block for percent and time left', () => {
    const status = buildVideoEditStatus(meta('running'), progress, NOW, NOW)
    expect(status).toMatchObject({ label: 'Trimming intro', phase: 'running', percent: 50 })
    expect(status?.secondsLeft).toBe(10)
  })

  it('holds a running edit at 99 even when ffmpeg reaches the end', () => {
    const status = buildVideoEditStatus(meta('running'), 'out_time_us=40000000\n', NOW, NOW)
    expect(status?.percent).toBe(99)
    expect(status?.secondsLeft).toBeNull()
  })

  it('shows a finished edit for a while, then hides it', () => {
    expect(buildVideoEditStatus(meta('done'), progress, NOW, NOW)?.percent).toBe(100)
    expect(buildVideoEditStatus(meta('done'), progress, NOW - 20_000, NOW)).toBeNull()
  })

  it('hides a running edit that stopped writing', () => {
    expect(buildVideoEditStatus(meta('running'), progress, NOW - 60_000, NOW)).toBeNull()
  })
})
