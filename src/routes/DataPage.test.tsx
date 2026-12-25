import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '@/App'
import { settings as settingsRepo } from '@/db/repos'
import { resetDb } from '@/db/test-utils'

/**
 * The Data page's backup status card and storage row, driven through the
 * page's route. The file's content is proven elsewhere: here the object URL,
 * the anchor click and `navigator.storage` are browser boundaries that jsdom
 * lacks.
 */

const realCreateObjectURL = URL.createObjectURL
const realRevokeObjectURL = URL.revokeObjectURL

/** Fakes only the clock reading, so timers and Dexie keep running. */
function setClock(date: Date) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(date)
}

/**
 * Stands in for the browser's StorageManager. Like the real one, its methods
 * only work when called on the object itself.
 */
function stubStorage({
  persisted,
  onPersist,
}: {
  persisted: boolean
  onPersist?: () => Promise<boolean>
}) {
  const storage = {
    granted: persisted,
    async persisted() {
      return this.granted
    },
    async persist() {
      this.granted = onPersist ? await onPersist() : this.granted
      return this.granted
    },
  }
  Object.defineProperty(navigator, 'storage', { value: storage, configurable: true })
}

function renderDataPage() {
  window.history.pushState({}, '', '/more/data')
  render(<App />)
}

beforeEach(async () => {
  await resetDb()
  await settingsRepo.getOrInit()
  URL.createObjectURL = () => 'blob:backup'
  URL.revokeObjectURL = () => {}
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  URL.createObjectURL = realCreateObjectURL
  URL.revokeObjectURL = realRevokeObjectURL
  Reflect.deleteProperty(navigator, 'storage')
  window.history.pushState({}, '', '/')
})

describe('Data page backup card', () => {
  it('goes from "Never" to "Today" on export and keeps the reminder snooze', async () => {
    const exportedAt = new Date(2026, 11, 25, 9, 30)
    setClock(exportedAt)
    const backup = { lastExportAt: undefined, reminderSnoozedUntil: 1_800_000_000_000 }
    await settingsRepo.update({ backup })
    const user = userEvent.setup()
    renderDataPage()

    expect(await screen.findByText('Never')).toBeInTheDocument()
    expect(screen.getByText('No backup yet')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Export backup' }))

    expect(await screen.findByText('Today')).toBeInTheDocument()
    expect(screen.getByText('Dec 25, 2026 · Full backup, can be restored')).toBeInTheDocument()
    expect(screen.queryByText('Never')).not.toBeInTheDocument()
    await waitFor(async () => {
      expect((await settingsRepo.get())?.backup).toEqual({
        lastExportAt: exportedAt.getTime(),
        reminderSnoozedUntil: 1_800_000_000_000,
      })
    })
  })

  it('shows an error and keeps the previous backup date when the export fails', async () => {
    setClock(new Date(2026, 11, 25, 9, 30))
    const lastExportAt = new Date(2026, 11, 22, 18, 0).getTime()
    await settingsRepo.update({ backup: { lastExportAt } })
    URL.createObjectURL = () => {
      throw new Error('forced')
    }
    const user = userEvent.setup()
    renderDataPage()

    expect(await screen.findByText('3 days ago')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Export backup' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't export your backup. Try again.",
    )
    expect(screen.getByText('3 days ago')).toBeInTheDocument()
    expect((await settingsRepo.get())?.backup).toEqual({ lastExportAt })
  })

  it.each([
    {
      name: 'three days ago',
      viewedAt: new Date(2026, 11, 25, 9, 30),
      lastExportAt: new Date(2026, 11, 22, 18, 0),
      relative: '3 days ago',
      detail: 'Dec 22, 2026 · Full backup, can be restored',
    },
    {
      name: 'minutes ago but before midnight',
      viewedAt: new Date(2026, 11, 25, 0, 5),
      lastExportAt: new Date(2026, 11, 24, 23, 50),
      relative: 'Yesterday',
      detail: 'Dec 24, 2026 · Full backup, can be restored',
    },
  ])(
    'counts calendar days for a backup made $name',
    async ({ viewedAt, lastExportAt, relative, detail }) => {
      setClock(viewedAt)
      await settingsRepo.update({ backup: { lastExportAt: lastExportAt.getTime() } })
      renderDataPage()

      expect(await screen.findByText(relative)).toBeInTheDocument()
      expect(screen.getByText(detail)).toBeInTheDocument()
    },
  )
})

describe('Data page storage row', () => {
  it('reads "Persisted" with nothing to retry when the browser keeps the data', async () => {
    stubStorage({ persisted: true })
    renderDataPage()

    expect(await screen.findByText('Persisted')).toBeInTheDocument()
    expect(screen.queryByText('Best-effort')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('goes from "Best-effort" to "Persisted" when "Try again" is granted', async () => {
    stubStorage({ persisted: false, onPersist: async () => true })
    const user = userEvent.setup()
    renderDataPage()

    expect(await screen.findByText('Best-effort')).toBeInTheDocument()
    expect(screen.queryByText('Persisted')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('Persisted')).toBeInTheDocument()
    expect(screen.queryByText('Best-effort')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it.each([
    { how: 'answers no', onPersist: async () => false },
    {
      how: 'rejects',
      onPersist: async () => {
        throw new Error('forced')
      },
    },
  ])('says Chrome refused and keeps "Try again" when persist() $how', async ({ onPersist }) => {
    const refusal =
      "Chrome didn't allow it yet. Installing the app or allowing notifications can help."
    stubStorage({ persisted: false, onPersist })
    const user = userEvent.setup()
    renderDataPage()

    expect(await screen.findByText('Best-effort')).toBeInTheDocument()
    expect(screen.queryByText(refusal)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText(refusal)).toBeInTheDocument()
    expect(screen.getByText('Best-effort')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('reads "Best-effort" with no "Try again" when the browser has no Storage API', async () => {
    renderDataPage()

    expect(await screen.findByText('Best-effort')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })
})
