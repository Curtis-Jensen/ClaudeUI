/**
 * Stalled-session detector (host side). A turn whose engine process died, was
 * stopped by the system, or has gone quiet for too long otherwise shows
 * "working" forever. Every {@link STALL_SWEEP_INTERVAL_MS} this asks each
 * session that supports it for a {@link StallProbe}, judges it with the pure
 * {@link judgeStall}, and replicates the verdict on `session:stall` (only when
 * it changes). Advisory only: nothing is killed here — the user presses
 * "Restart session" (`session:restart-stalled`).
 */
import { execFile } from 'child_process'
import type { StallInfo, StallProbe, StallReason } from '../../shared/types'
import type { ISession } from '../providers/ISession'
import { logger } from './logger'

/** How often running sessions are checked. */
export const STALL_SWEEP_INTERVAL_MS = 30_000
/** A turn must have been running this long before it is judged at all. */
export const STALL_MIN_TURN_MS = 3 * 60_000
/** No inbound frame for this long, with no tool call open → `silent`. */
export const STALL_SILENCE_MS = 5 * 60_000
/** The same while a tool call is open: Bash allows up to 10 min, plus 2 min grace. */
export const STALL_TOOL_SILENCE_MS = 12 * 60_000

/** A probe plus the results of the (impure) process checks, so judgement stays pure. */
export interface StallFacts extends StallProbe {
  /** The pid is known and `kill(pid, 0)` says it is gone. */
  pidDead: boolean
  /** The process is stopped (POSIX `T` state). */
  pidStopped: boolean
}

/** First match wins; see the spec table in the header of each rule. */
export function judgeStall(facts: StallFacts, now: number): StallReason | null {
  // 1. Only a running turn that has run long enough is judged.
  if (!facts.running || facts.turnStartedAt === null) return null
  if (now - facts.turnStartedAt < STALL_MIN_TURN_MS) return null
  // 2. The process is gone.
  if (facts.processExited || facts.pidDead) return 'dead'
  // 3. The process is stopped.
  if (facts.pidStopped) return 'stopped'
  // 4. Waiting on the user is not a stall.
  if (facts.approvalParked) return null
  // 5. Background tasks may legitimately run quietly.
  if (facts.liveTaskCount > 0) return null
  // 6. Silence.
  const silence = now - facts.lastActivityAt
  const limit = facts.openToolCount > 0 ? STALL_TOOL_SILENCE_MS : STALL_SILENCE_MS
  return silence >= limit ? 'silent' : null
}

/** The impure process checks, injectable for tests. */
export interface ProcessProbe {
  isAlive(pid: number): boolean
  isStopped(pid: number): Promise<boolean>
}

export const defaultProcessProbe: ProcessProbe = {
  isAlive(pid) {
    try {
      process.kill(pid, 0)
      return true
    } catch (err) {
      // EPERM: it exists, it just is not ours to signal.
      return (err as NodeJS.ErrnoException)?.code !== 'ESRCH'
    }
  },
  isStopped(pid) {
    if (process.platform === 'win32') return Promise.resolve(false)
    return new Promise((resolve) => {
      execFile('ps', ['-o', 'stat=', '-p', String(pid)], (err, stdout) => {
        resolve(!err && stdout.trim().startsWith('T'))
      })
    })
  }
}

export interface StallMonitorDeps {
  manager: { forEach(fn: (session: ISession) => void): void }
  emit: (channel: string, args: unknown[]) => void
  processProbe?: ProcessProbe
  now?: () => number
  intervalMs?: number
}

export interface StallMonitor {
  start(): void
  stop(): void
  sweep(): Promise<void>
}

export function createStallMonitor(deps: StallMonitorDeps): StallMonitor {
  const probe = deps.processProbe ?? defaultProcessProbe
  const now = deps.now ?? Date.now
  const intervalMs = deps.intervalMs ?? STALL_SWEEP_INTERVAL_MS
  /** What was last emitted per routing id (only stalled sessions are kept). */
  const emitted = new Map<string, StallInfo>()
  let timer: ReturnType<typeof setInterval> | null = null
  let sweeping = false

  async function judge(
    session: ISession,
    at: number
  ): Promise<{ reason: StallReason | null; facts: StallFacts | null }> {
    const p = session.stallProbe?.()
    if (!p) return { reason: null, facts: null }
    let pidDead = false
    let pidStopped = false
    // The process checks only matter once the turn is old enough to be judged.
    if (p.running && p.turnStartedAt !== null && at - p.turnStartedAt >= STALL_MIN_TURN_MS) {
      if (p.pid !== null && !p.processExited) {
        pidDead = !probe.isAlive(p.pid)
        if (!pidDead) pidStopped = await probe.isStopped(p.pid)
      }
    }
    const facts: StallFacts = { ...p, pidDead, pidStopped }
    return { reason: judgeStall(facts, at), facts }
  }

  async function sweep(): Promise<void> {
    if (sweeping) return
    sweeping = true
    try {
      const sessions: ISession[] = []
      deps.manager.forEach((s) => {
        if (s.stallProbe) sessions.push(s)
      })
      const seen = new Set<string>()
      for (const session of sessions) {
        const id = session.routingId
        seen.add(id)
        const at = now()
        let verdict: Awaited<ReturnType<typeof judge>>
        try {
          verdict = await judge(session, at)
        } catch (err) {
          logger.warn('StallMonitor', `probe of ${id} failed`, err)
          continue
        }
        const prev = emitted.get(id)
        const { reason, facts } = verdict
        if (reason && facts) {
          if (prev?.reason === reason) continue
          const info: StallInfo = { reason, detectedAt: at, lastActivityAt: facts.lastActivityAt }
          emitted.set(id, info)
          deps.emit('session:stall', [id, info])
          logger.warn(
            'StallMonitor',
            `session ${id} stalled: ${reason}, silent ${Math.round((at - facts.lastActivityAt) / 1000)}s, pid ${facts.pid ?? '?'}`
          )
        } else if (prev) {
          emitted.delete(id)
          deps.emit('session:stall', [id, null])
          logger.info('StallMonitor', `session ${id} no longer stalled (was ${prev.reason})`)
        }
      }
      // A session that left the manager is no longer tracked; nothing to emit for it.
      for (const id of [...emitted.keys()]) {
        if (!seen.has(id)) emitted.delete(id)
      }
    } finally {
      sweeping = false
    }
  }

  return {
    start() {
      if (timer) return
      timer = setInterval(() => void sweep(), intervalMs)
      timer.unref?.()
    },
    stop() {
      if (timer) clearInterval(timer)
      timer = null
    },
    sweep
  }
}
