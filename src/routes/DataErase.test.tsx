import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import App from '@/App'
import { db } from '@/db/ledger'
import { programs, settings as settingsRepo } from '@/db/repos'
import { resetDb } from '@/db/test-utils'

/**
 * Erasing from the Data page, driven through its route, up to the reload.
 * jsdom cannot reload, so the offline e2e spec covers an erase that succeeds.
 */

/** Every row of every table, the outbox included. */
async function readDatabase() {
  const entries = await Promise.all(
    db.tables.map(async (table) => [table.name, await table.toArray()] as const),
  )
  return Object.fromEntries(entries)
}

function renderDataPage() {
  window.history.pushState({}, '', '/more/data')
  render(<App />)
}

/** Taps the row and returns the sheet, which must be at step 1. */
async function openStep1(user: UserEvent) {
  await user.click(await screen.findByRole('button', { name: 'Erase all data' }))
  return screen.findByRole('dialog', { name: 'Erase all data?' })
}

async function openStep2(user: UserEvent) {
  const step1 = await openStep1(user)
  await user.click(within(step1).getByRole('button', { name: 'Continue' }))
  return screen.findByRole('dialog', { name: 'Type ERASE to confirm' })
}

const eraseField = (sheet: HTMLElement) => within(sheet).getByRole('textbox', { name: 'Type ERASE' })
const eraseButton = (sheet: HTMLElement) =>
  within(sheet).getByRole('button', { name: 'Erase everything' })

beforeEach(async () => {
  await resetDb()
  await settingsRepo.getOrInit()
  await programs.create({
    name: 'Push Pull Legs',
    isActive: true,
    isArchived: false,
    currentDayIndex: 0,
    currentCycleIndex: 0,
  })
})

afterEach(() => {
  vi.useRealTimers()
  window.history.pushState({}, '', '/')
})

describe('Erase all data', () => {
  it.each([
    {
      name: 'names the last backup date',
      lastExportAt: new Date(2026, 11, 22, 18, 0).getTime(),
      sentence: 'Your last backup was 3 days ago (Dec 22).',
    },
    {
      name: 'says when there has never been a backup',
      lastExportAt: undefined,
      sentence: 'You have never made a backup.',
    },
  ])('$name before anything is erased', async ({ lastExportAt, sentence }) => {
    // Fakes only the clock reading, so timers and Dexie keep running.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 25, 9, 30))
    await settingsRepo.update({ backup: { lastExportAt } })
    renderDataPage()

    expect(await openStep1(userEvent.setup())).toHaveTextContent(sentence)
  })

  it('turns on "Erase everything" only for exactly ERASE', async () => {
    const user = userEvent.setup()
    renderDataPage()
    const sheet = await openStep2(user)

    expect(eraseButton(sheet)).toBeDisabled()
    for (const text of ['erase', 'ERAS', 'ERASE ']) {
      await user.clear(eraseField(sheet))
      await user.type(eraseField(sheet), text)
      expect(eraseField(sheet)).toHaveValue(text)
      expect(eraseButton(sheet)).toBeDisabled()
    }

    await user.clear(eraseField(sheet))
    await user.type(eraseField(sheet), 'ERASE')
    expect(eraseButton(sheet)).toBeEnabled()
  })

  it.each([
    { step: 'step 1', open: openStep1 },
    {
      step: 'step 2 with ERASE typed',
      open: async (user: UserEvent) => {
        const sheet = await openStep2(user)
        await user.type(eraseField(sheet), 'ERASE')
        return sheet
      },
    },
  ])('changes nothing on Cancel at $step and starts over next time', async ({ open }) => {
    const user = userEvent.setup()
    const before = await readDatabase()
    renderDataPage()

    const sheet = await open(user)
    await user.click(within(sheet).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await readDatabase()).toEqual(before)
    expect(eraseField(await openStep2(user))).toHaveValue('')
  })

  it('says nothing was deleted when the erase fails, and can be tried again', async () => {
    const user = userEvent.setup()
    const before = await readDatabase()
    const failToDelete = () => {
      throw new Error('forced')
    }
    db.settings.hook('deleting', failToDelete)
    try {
      renderDataPage()
      const sheet = await openStep2(user)
      await user.type(eraseField(sheet), 'ERASE')
      await user.click(eraseButton(sheet))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        "Couldn't erase your data. Nothing was deleted.",
      )
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(await readDatabase()).toEqual(before)

      const retry = await openStep2(user)
      await user.type(eraseField(retry), 'ERASE')
      expect(eraseButton(retry)).toBeEnabled()
    } finally {
      db.settings.hook('deleting').unsubscribe(failToDelete)
    }
  })
})
