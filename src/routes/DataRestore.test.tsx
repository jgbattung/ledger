import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import App from '@/App'
import { db } from '@/db/ledger'
import { settings as settingsRepo } from '@/db/repos'
import { resetDb } from '@/db/test-utils'
import type { Program, Workout } from '@/db/types'
import { useSessionStore } from '@/stores/sessionStore'

/**
 * Restoring a backup from the Data page, driven through its route, up to the
 * reload. jsdom cannot reload, so the offline e2e spec covers a restore that
 * succeeds.
 */

const base = { createdAt: 1, updatedAt: 2, deletedAt: null }
const deleted = { ...base, deletedAt: 3 }

const PROGRAM: Program = {
  ...base,
  id: 'p1',
  name: 'Push Pull Legs',
  isActive: true,
  isArchived: false,
  currentDayIndex: 0,
  currentCycleIndex: 0,
}
const IN_PROGRESS: Workout = {
  ...base,
  id: 'live',
  name: 'Leg day',
  startedAt: 30,
  status: 'in_progress',
  pausedAt: null,
}

/** A backup file made on Dec 22, 2026 at 9:14 PM. Tables not given are empty. */
async function backupFile(tables: Record<string, object[]>): Promise<File> {
  const userTables = db.tables.map((table) => table.name).filter((name) => name !== 'syncState')
  const file = {
    format: 'ledger-backup',
    schemaVersion: db.verno,
    exportedAt: new Date(2026, 11, 22, 21, 14).getTime(),
    appName: 'Ledger',
    tables: {
      ...Object.fromEntries(userTables.map((name) => [name, []])),
      settings: [await settingsRepo.get()],
      ...tables,
    },
  }
  return new File([JSON.stringify(file)], 'ledger-backup-2026-12-22.json', {
    type: 'application/json',
  })
}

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

const findRestoreRow = () => screen.findByRole('button', { name: /^Restore from backup/ })

/** Taps the row and reports whether that opened the file picker. */
async function tapRestoreRow(user: UserEvent): Promise<boolean> {
  const row = await findRestoreRow()
  let opened = false
  const onClick = () => {
    opened = true
  }
  const input = screen.getByLabelText('Backup file')
  input.addEventListener('click', onClick)
  await user.click(row)
  input.removeEventListener('click', onClick)
  return opened
}

async function pickFile(user: UserEvent, file: File) {
  expect(await tapRestoreRow(user)).toBe(true)
  await user.upload(screen.getByLabelText('Backup file'), file)
}

const findPreview = () => screen.findByRole('dialog', { name: 'Restore this backup?' })

beforeEach(async () => {
  await resetDb()
  useSessionStore.setState(useSessionStore.getInitialState(), true)
  await settingsRepo.getOrInit()
  await db.programs.add({ ...PROGRAM, name: 'Current program' })
  window.history.pushState({}, '', '/')
})

describe('Restore from backup', () => {
  it('previews the export date and live counts, and Cancel changes nothing', async () => {
    const rows = (count: number, prefix: string) =>
      Array.from({ length: count }, (_, i) => ({ ...base, id: `${prefix}${i}` }))
    const file = await backupFile({
      workouts: [
        { ...base, id: 'w1', name: 'Push', startedAt: 10, finishedAt: 20, status: 'finished' },
        { ...base, id: 'w2', name: 'Pull', startedAt: 30, finishedAt: 40, status: 'finished' },
        { ...deleted, id: 'w3', name: 'Legs', startedAt: 50, finishedAt: 60, status: 'finished' },
        { ...base, id: 'w4', name: 'Legs', startedAt: 70, status: 'discarded' },
        IN_PROGRESS,
      ],
      sets: [...rows(1234, 's'), { ...deleted, id: 'gone' }],
      programs: [
        PROGRAM,
        { ...PROGRAM, id: 'p2', isActive: false },
        { ...PROGRAM, id: 'p3', isActive: false, isArchived: true },
        { ...PROGRAM, ...deleted, id: 'p4' },
      ],
      customExercises: [...rows(1, 'c'), { ...deleted, id: 'gone' }],
      bodyMetrics: [...rows(5, 'b'), { ...deleted, id: 'gone' }],
      photos: [...rows(4, 'ph'), { ...deleted, id: 'gone' }],
    })
    const user = userEvent.setup()
    renderDataPage()
    await findRestoreRow()
    const before = await readDatabase()

    await pickFile(user, file)

    const preview = await findPreview()
    expect(preview).toHaveAccessibleDescription(
      'Exported Dec 22, 2026, 9:14 PM. This replaces everything on this phone.',
    )
    const text = (role: string) =>
      within(preview)
        .getAllByRole(role)
        .map((element) => element.textContent)
    expect(text('term')).toEqual([
      'Workouts',
      'Sets',
      'Programs',
      'Custom exercises',
      'Body metrics',
      'Photos',
    ])
    expect(text('definition')).toEqual(['2', '1,234', '3', '1', '5', '4'])

    await user.click(within(preview).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await readDatabase()).toEqual(before)
  })

  it('shows why a bad file was rejected, with no preview and no change', async () => {
    const user = userEvent.setup()
    renderDataPage()
    await findRestoreRow()
    const before = await readDatabase()

    await pickFile(user, new File(['not a backup'], 'notes.json', { type: 'application/json' }))

    expect(await screen.findByRole('alert')).toHaveTextContent("This file isn't a Ledger backup.")
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await readDatabase()).toEqual(before)
  })

  it('opens no file picker while a workout is in progress', async () => {
    await db.workouts.add(IN_PROGRESS)
    const user = userEvent.setup()
    renderDataPage()
    await screen.findByRole('link', { name: 'Open workout, Leg day' })

    expect(await tapRestoreRow(user)).toBe(false)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Finish or discard your workout first',
    )
  })

  it.each([
    {
      name: 'a write fails',
      programs: [PROGRAM, PROGRAM],
      whilePreviewIsOpen: async () => {},
      message: "Couldn't restore this backup. Your data wasn't changed.",
    },
    {
      name: 'a workout was started after the preview opened',
      programs: [PROGRAM],
      whilePreviewIsOpen: async () => {
        await db.workouts.add(IN_PROGRESS)
      },
      message: 'Finish or discard your workout first',
    },
  ])(
    'closes the preview, says why and stays usable when $name',
    async ({ programs, whilePreviewIsOpen, message }) => {
      const file = await backupFile({ programs })
      const user = userEvent.setup()
      renderDataPage()
      await pickFile(user, file)
      const preview = await findPreview()
      await whilePreviewIsOpen()
      const before = await readDatabase()

      await user.click(within(preview).getByRole('button', { name: 'Replace my data' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(message)
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(await readDatabase()).toEqual(before)

      // The same file again: the row works and nothing is stuck on "Restoring…".
      expect(await findRestoreRow()).toBeEnabled()
      await pickFile(user, file)
      expect(
        within(await findPreview()).getByRole('button', { name: 'Replace my data' }),
      ).toBeEnabled()
    },
  )
})
