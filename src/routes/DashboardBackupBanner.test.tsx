import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '@/App'
import { db } from '@/db/ledger'
import { programs, settings as settingsRepo } from '@/db/repos'
import { resetDb } from '@/db/test-utils'
import type { Settings } from '@/db/types'
import { seedProgram } from '@/routes/editorTestUtils'
import { useSessionStore } from '@/stores/sessionStore'

/** The stale-backup banner, driven through the app's own routes. */

const NOW = new Date(2026, 11, 26, 9, 30)
const NINE_DAYS_AGO = new Date(2026, 11, 17, 9, 0).getTime()
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

const realCreateObjectURL = URL.createObjectURL

/** Written straight to the row: `settingsRepo.update` drops `createdAt`. */
async function storeSettings(patch: Partial<Settings>) {
  await settingsRepo.getOrInit()
  await db.settings.update('settings', patch)
}

const findBanner = () => screen.findByRole('region', { name: 'Backup reminder' })

beforeEach(async () => {
  // Fakes only the clock reading, so timers and Dexie keep running.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  await resetDb()
  useSessionStore.getState().reset()
  window.history.pushState({}, '', '/')
})

afterEach(() => {
  vi.useRealTimers()
  URL.createObjectURL = realCreateObjectURL
  useSessionStore.getState().reset()
  window.history.pushState({}, '', '/')
})

describe('Stale-backup banner', () => {
  it('shows on the Dashboard only, counting the days since the first launch', async () => {
    await storeSettings({ createdAt: NINE_DAYS_AGO })
    const programId = await seedProgram('PPL', [{ name: 'Push', ids: ['barbell-bench-press'] }])
    const tree = (await programs.loadTree(programId))!
    await useSessionStore.getState().start(programId, tree.days[0].day.id)
    const user = userEvent.setup()
    render(<App />)

    expect(await screen.findByText('No backup in 9 days')).toBeInTheDocument()

    // Settings are loaded from here on, so an absent banner is not a pending one.
    const nav = screen.getByRole('navigation', { name: 'Primary' })
    await user.click(within(nav).getByRole('link', { name: 'Workout' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Workout' })).toBeInTheDocument()
    expect(screen.queryByText(/No backup in/)).not.toBeInTheDocument()

    await user.click(within(nav).getByRole('link', { name: 'More' }))
    await user.click(screen.getByRole('link', { name: 'Data & export' }))
    expect(await screen.findByText('Never')).toBeInTheDocument()
    expect(screen.queryByText(/No backup in/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('link', { name: 'Open workout, Push' }))
    expect((await screen.findAllByText('Barbell Bench Press')).length).toBeGreaterThan(0)
    expect(window.location.pathname).toBe('/session')
    expect(screen.queryByText(/No backup in/)).not.toBeInTheDocument()
  })

  it('"Later" hides it, snoozes it for 7 days and keeps the last backup date', async () => {
    await storeSettings({
      createdAt: new Date(2026, 10, 1).getTime(),
      backup: { lastExportAt: NINE_DAYS_AGO },
    })
    const user = userEvent.setup()
    render(<App />)

    const banner = await findBanner()
    await user.click(within(banner).getByRole('button', { name: 'Later' }))

    await waitFor(() => expect(banner).not.toBeInTheDocument())
    await waitFor(async () => {
      expect((await settingsRepo.get())?.backup).toEqual({
        lastExportAt: NINE_DAYS_AGO,
        reminderSnoozedUntil: NOW.getTime() + SEVEN_DAYS_MS,
      })
    })
  })

  it('stays with an error and keeps the last backup date when "Export now" fails', async () => {
    await storeSettings({
      createdAt: new Date(2026, 10, 1).getTime(),
      backup: { lastExportAt: NINE_DAYS_AGO },
    })
    URL.createObjectURL = () => {
      throw new Error('forced')
    }
    const user = userEvent.setup()
    render(<App />)

    const banner = await findBanner()
    await user.click(within(banner).getByRole('button', { name: 'Export now' }))

    expect(await within(banner).findByRole('alert')).toHaveTextContent(
      "Couldn't export your backup. Try again.",
    )
    expect(within(banner).getByText('No backup in 9 days')).toBeInTheDocument()
    expect((await settingsRepo.get())?.backup).toEqual({ lastExportAt: NINE_DAYS_AGO })
  })
})
