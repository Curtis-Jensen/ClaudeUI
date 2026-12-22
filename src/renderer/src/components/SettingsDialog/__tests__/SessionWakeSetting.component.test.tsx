/**
 * Settings › Sessions & autonomy › Waking sessions (ADR-104 §6): whether a session's message
 * may reopen a closed session it started, and the per-sender daily cap. On when unset; the
 * toggle writes `false` to turn it off and removes the key to turn it back on.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { DEFAULT_SETTINGS, type AppSettings } from '../../../stores/session-store'
import { pageOf } from '../settings-pages'
import { DEFAULT_WAKE_DAILY_CAP } from '../../../../../shared/session-wake'

vi.mock('electron', async () => await import('../../../../../test/stubs/electron-shim'))

afterEach(cleanup)

const item = (): NonNullable<ReturnType<typeof pageOf>['groups'][number]['items']>[number] => {
  const group = pageOf('sessions').groups.find((g) => g.id === 'session-wake')
  const found = group?.items?.find((i) => i.key === 'sessionWake')
  if (!found) throw new Error('the Wake closed sessions item is not on the Sessions page')
  return found
}

function mount(over: Partial<AppSettings> = {}): ReturnType<typeof vi.fn> {
  const update = vi.fn()
  const row = item().render as unknown as (
    settings: AppSettings,
    update: (p: Partial<AppSettings>) => void
  ) => React.JSX.Element
  render(row({ ...DEFAULT_SETTINGS, ...over } as AppSettings, update))
  return update
}

describe('Wake closed sessions setting', () => {
  it('is on by default, with the default daily cap', () => {
    mount()
    expect(screen.getByTestId('SettingsSessionWake').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('SettingsSessionWakeCap').textContent).toContain(
      String(DEFAULT_WAKE_DAILY_CAP)
    )
  })

  it('turns off by writing false, and back on by removing the key', () => {
    const off = mount()
    fireEvent.click(screen.getByTestId('SettingsSessionWake'))
    expect(off).toHaveBeenCalledWith({ sessionWake: false })
    cleanup()

    const on = mount({ sessionWake: false })
    expect(screen.getByTestId('SettingsSessionWake').getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(screen.getByTestId('SettingsSessionWake'))
    expect(on).toHaveBeenCalledWith({ sessionWake: undefined })
  })

  it('shows a set cap', () => {
    mount({ sessionWakeDailyCap: 3 })
    expect(screen.getByTestId('SettingsSessionWakeCap').textContent).toContain('3')
  })
})
