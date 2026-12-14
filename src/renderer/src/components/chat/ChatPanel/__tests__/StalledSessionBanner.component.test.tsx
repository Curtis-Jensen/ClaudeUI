/**
 * The stalled-session banner above the composer. It renders the replicated per-session
 * `stall` flag and asks main to restart the session; the flag clears through the replica,
 * so these tests drive the store the way the replica would.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { EMPTY_SESSION_STATE, useSessionStore } from '../../../../stores/session-store'
import type { StallInfo } from '../../../../../../shared/types'
import { StalledSessionBanner, StalledSessionBannerView } from '../StalledSessionBanner'

vi.mock('electron', async () => await import('../../../../../../test/stubs/electron-shim'))

const api = { restartStalledSession: vi.fn() }

let initial: ReturnType<typeof useSessionStore.getState>
beforeEach(() => {
  initial = useSessionStore.getState()
  api.restartStalledSession.mockReset().mockResolvedValue(undefined)
  ;(window as unknown as { api: typeof api }).api = {
    ...(window as unknown as { api?: object }).api,
    ...api
  } as never
})
afterEach(() => {
  cleanup()
  useSessionStore.setState(initial, true)
})

const T = 1_000_000_000
const stallOf = (reason: StallInfo['reason'], silentMs = 6 * 60_000): StallInfo => ({
  reason,
  detectedAt: T,
  lastActivityAt: T - silentMs
})

function show(stall: StallInfo | null, active: string | null = 'X'): void {
  useSessionStore.setState({
    activeSessionId: active,
    sessions: { X: { ...EMPTY_SESSION_STATE, stall } }
  })
}

describe('StalledSessionBannerView', () => {
  it.each([
    ['dead', 'The engine process for this session has exited, but the turn never finished.'],
    ['stopped', 'The engine process for this session is paused by the system and is not running.'],
    ['silent', 'This session has not heard from its engine for 6 minutes and no tool is running.']
  ] as const)('explains a `%s` stall and what a restart does', (reason, text) => {
    render(
      <StalledSessionBannerView stall={stallOf(reason)} isMobile={false} onRestart={vi.fn()} />
    )
    const banner = screen.getByTestId('StalledSessionBanner')
    expect(banner.getAttribute('data-reason')).toBe(reason)
    expect(banner.querySelector('[role="alert"]')).not.toBeNull()
    expect(screen.getByTestId('StalledSessionBanner.text').textContent).toBe(
      `${text} Restarting kills only this session's process and reopens the conversation where it left off.`
    )
    expect(screen.getByTestId('StalledSessionBanner.restart').textContent).toBe('Restart session')
  })

  it('counts a single minute in the singular', () => {
    render(
      <StalledSessionBannerView
        stall={stallOf('silent', 60_000)}
        isMobile={false}
        onRestart={vi.fn()}
      />
    )
    expect(screen.getByTestId('StalledSessionBanner.text').textContent).toContain(
      'for 1 minute and'
    )
  })

  it('the button calls the handler; busy disables it; an error is shown', () => {
    const onRestart = vi.fn()
    const { rerender } = render(
      <StalledSessionBannerView stall={stallOf('dead')} isMobile={false} onRestart={onRestart} />
    )
    fireEvent.click(screen.getByTestId('StalledSessionBanner.restart'))
    expect(onRestart).toHaveBeenCalledTimes(1)
    rerender(
      <StalledSessionBannerView
        stall={stallOf('dead')}
        busy
        error="it broke"
        isMobile={false}
        onRestart={onRestart}
      />
    )
    expect((screen.getByTestId('StalledSessionBanner.restart') as HTMLButtonElement).disabled).toBe(
      true
    )
    expect(screen.getByTestId('StalledSessionBanner.error').textContent).toBe('it broke')
  })
})

describe('StalledSessionBanner', () => {
  it('renders nothing without a stall or an active session', () => {
    show(null)
    const { container } = render(<StalledSessionBanner isMobile={false} />)
    expect(container.innerHTML).toBe('')
    cleanup()
    show(stallOf('dead'), null)
    expect(render(<StalledSessionBanner isMobile={false} />).container.innerHTML).toBe('')
  })

  it('Restart session asks main to restart the active session', async () => {
    show(stallOf('silent'))
    render(<StalledSessionBanner isMobile={false} />)
    fireEvent.click(screen.getByTestId('StalledSessionBanner.restart'))
    await waitFor(() => expect(api.restartStalledSession).toHaveBeenCalledWith('X'))
    await waitFor(() =>
      expect(
        (screen.getByTestId('StalledSessionBanner.restart') as HTMLButtonElement).disabled
      ).toBe(false)
    )
  })

  it('shows the error when the restart is refused', async () => {
    api.restartStalledSession.mockRejectedValueOnce(new Error('not permitted'))
    show(stallOf('dead'))
    render(<StalledSessionBanner isMobile={false} />)
    fireEvent.click(screen.getByTestId('StalledSessionBanner.restart'))
    await waitFor(() =>
      expect(screen.getByTestId('StalledSessionBanner.error').textContent).toBe('not permitted')
    )
  })
})
