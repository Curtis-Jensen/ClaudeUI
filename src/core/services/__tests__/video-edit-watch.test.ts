import { describe, expect, it } from 'vitest'
import { buildVideoEditStatus, buildVideoJobStatus } from '../video-edit-watch'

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

describe('buildVideoJobStatus', () => {
  // A 200s job started 100s ago; 60s of steps finished, the running step is 20s in.
  const job = (status: string): string =>
    `label=Clip highlights\ntotal_us=200000000\ndone_us=60000000\nstarted=${NOW / 1000 - 100}\nstatus=${status}\n`

  it('adds the running step to the finished steps', () => {
    const status = buildVideoJobStatus(job('running'), meta('running'), progress, NOW, NOW)
    expect(status).toMatchObject({ label: 'Clip highlights', phase: 'running', percent: 40 })
    expect(status?.startedAt).toBe(NOW - 100_000)
    // 40% took 100s, so 60% more takes 150s.
    expect(status?.secondsLeft).toBe(150)
  })

  it('does not count a finished step twice', () => {
    const status = buildVideoJobStatus(job('running'), meta('done'), progress, NOW, NOW)
    expect(status?.percent).toBe(30)
  })

  it('ignores a step left over from before the job started', () => {
    const oldStep = meta('running').replace(/started=\d+/, `started=${NOW / 1000 - 500}`)
    expect(buildVideoJobStatus(job('running'), oldStep, progress, NOW, NOW)?.percent).toBe(30)
  })

  it('stays up between steps, and hides a job abandoned for 20 minutes', () => {
    expect(buildVideoJobStatus(job('running'), '', '', NOW - 5 * 60_000, NOW)).not.toBeNull()
    expect(buildVideoJobStatus(job('running'), '', '', NOW - 21 * 60_000, NOW)).toBeNull()
  })

  it('shows a finished job briefly', () => {
    expect(buildVideoJobStatus(job('done'), '', '', NOW, NOW)?.percent).toBe(100)
    expect(buildVideoJobStatus(job('done'), '', '', NOW - 20_000, NOW)).toBeNull()
  })
})
