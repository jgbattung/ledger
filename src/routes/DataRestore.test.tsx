import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import App from '@/App'
import { db } from '@/db/ledger'
import { customExercises, settings as settingsRepo } from '@/db/repos'
import { holdTransaction, resetDb } from '@/db/test-utils'
import type { Workout } from '@/db/types'
import { useSessionStore } from '@/stores/sessionStore'
import { addCopy, LAUNCH_BACKUPS, type BackupFile } from '@/test/launchBackups'

/**
 * Restoring a backup from the Data page, driven through its route, up to the
 * reload. jsdom cannot reload, so the offline e2e spec covers a restore that
 * succeeds. The object URL and the anchor click are browser boundaries that
 * jsdom lacks.
 */

const base = { createdAt: 1, updatedAt: 2, deletedAt: null }

const IN_PROGRESS: Workout = {
  ...base,
  id: 'live',
  name: 'Leg day',
  startedAt: 30,
  status: 'in_progress',
  pausedAt: null,
}

/** A launch backup made on Dec 22, 2026 at 9:14 PM. */
function backup(change: (file: BackupFile) => void = () => {}): BackupFile {
  const file = LAUNCH_BACKUPS.paused()
  file.exportedAt = new Date(2026, 11, 22, 21, 14).getTime()
  change(file)
  return file
}

const asFile = (contents: string) =>
  new File([contents], 'ledger-backup-2026-12-22.json', { type: 'application/json' })
const backupFile = (change?: (file: BackupFile) => void) => asFile(JSON.stringify(backup(change)))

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

const PROTECT = 'Save your current data first'
const CONFIRM = 'Restore this file?'
const button = (sheet: HTMLElement, name: string) => within(sheet).getByRole('button', { name })
const findSheet = (name: string) => screen.findByRole('dialog', { name })
const sheetsGone = () =>
  waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

/** Exports in the open safety step and says the file was kept. */
async function saveSafetyCopy(user: UserEvent) {
  await user.click(button(await findSheet(PROTECT), 'Export backup'))
  await user.click(await screen.findByRole('button', { name: 'I kept the file' }))
}

const realCreateObjectURL = URL.createObjectURL
const realRevokeObjectURL = URL.revokeObjectURL
let downloads = 0

beforeEach(async () => {
  downloads = 0
  URL.createObjectURL = () => 'blob:backup'
  URL.revokeObjectURL = () => {}
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
    downloads += 1
  })
  await resetDb()
  useSessionStore.setState(useSessionStore.getInitialState(), true)
  await settingsRepo.getOrInit()
})

afterEach(() => {
  vi.restoreAllMocks()
  URL.createObjectURL = realCreateObjectURL
  URL.revokeObjectURL = realRevokeObjectURL
  window.history.pushState({}, '', '/')
})

const addOwnData = () =>
  customExercises.create({ name: 'Mine', primaryMuscles: ['quads'], secondaryMuscles: [] })

describe('Restore from backup on a phone with data', () => {
  it('asks for a safety copy and a promise that it was kept before it offers to replace anything', async () => {
    await addOwnData()
    const user = userEvent.setup()
    renderDataPage()
    await pickFile(user, backupFile())

    const protect = await findSheet(PROTECT)
    expect(protect).toHaveAccessibleDescription(
      'Export your current data and keep the file before replacing it.',
    )
    expect(screen.queryByRole('button', { name: 'I kept the file' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Replace my data' })).not.toBeInTheDocument()
    expect(downloads).toBe(0)

    await user.click(button(protect, 'Export backup'))
    const kept = await screen.findByRole('button', { name: 'I kept the file' })
    expect(downloads).toBe(1)
    expect(await findSheet(PROTECT)).toHaveAccessibleDescription(
      'Check the downloaded file before continuing.',
    )
    expect(screen.queryByRole('button', { name: 'Replace my data' })).not.toBeInTheDocument()

    await user.click(kept)
    const confirm = await findSheet(CONFIRM)
    expect(button(confirm, 'Replace my data')).toBeEnabled()
    // So a second Enter cannot replace anything. The e2e spec covers a double tap.
    await waitFor(() => expect(button(confirm, 'Cancel')).toHaveFocus())
  })

  it.each<{ when: string; reach: (user: UserEvent) => Promise<unknown> }>([
    { when: 'before the export', reach: () => findSheet(PROTECT) },
    {
      when: 'after the download',
      reach: async (user) => {
        await user.click(button(await findSheet(PROTECT), 'Export backup'))
        await screen.findByRole('button', { name: 'I kept the file' })
      },
    },
    {
      when: 'at the confirmation',
      reach: async (user) => {
        await saveSafetyCopy(user)
        await findSheet(CONFIRM)
      },
    },
    {
      when: 'after an export that failed',
      reach: async (user) => {
        URL.createObjectURL = () => {
          throw new Error('forced')
        }
        await user.click(button(await findSheet(PROTECT), 'Export backup'))
        expect(await screen.findByRole('alert')).toHaveTextContent(
          "Couldn't export your backup. Try again.",
        )
        expect(button(await findSheet(PROTECT), 'Export backup')).toBeEnabled()
        URL.createObjectURL = () => 'blob:backup'
      },
    },
  ])('changes nothing on Cancel $when, and the next pick starts over', async ({ reach }) => {
    await addOwnData()
    const user = userEvent.setup()
    renderDataPage()
    const row = await findRestoreRow()
    const before = await readDatabase()
    await pickFile(user, backupFile())

    await reach(user)
    await user.click(button(screen.getByRole('dialog'), 'Cancel'))

    await sheetsGone()
    await waitFor(() => expect(row).toHaveFocus())
    expect(await readDatabase()).toEqual(before)
    await pickFile(user, backupFile())
    expect(button(await findSheet(PROTECT), 'Export backup')).toBeEnabled()
  })

  it('an export cancelled while it was prepared changes nothing and does not count for the next pick', async () => {
    await addOwnData()
    const user = userEvent.setup()
    renderDataPage()
    await findRestoreRow()
    const before = await readDatabase()
    await pickFile(user, backupFile())
    const protect = await findSheet(PROTECT)

    const everyUserTable = db.tables.map((table) => table.name).filter((name) => name !== 'syncState')
    const { release, requested } = holdTransaction(everyUserTable)
    await user.click(button(protect, 'Export backup'))
    await waitFor(() => expect(requested()).toBe(1))
    expect(button(protect, 'Exporting…')).toBeDisabled()
    await user.click(button(protect, 'Cancel'))
    await sheetsGone()
    release()
    await waitFor(() => expect(downloads).toBe(1))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await readDatabase()).toEqual(before)
    await pickFile(user, backupFile())
    expect(button(await findSheet(PROTECT), 'Export backup')).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'I kept the file' })).not.toBeInTheDocument()
  })

  it.each([
    {
      name: 'only a deleted row',
      fill: async () => customExercises.softDelete((await addOwnData()).id),
    },
    { name: 'only a changed preference', fill: () => settingsRepo.update({ unit: 'lb' }) },
  ])('asks for a safety copy with $name too', async ({ fill }) => {
    await fill()
    const user = userEvent.setup()
    renderDataPage()
    await pickFile(user, backupFile())

    expect(await findSheet(PROTECT)).toBeInTheDocument()
  })

  it.each([
    {
      name: 'a write fails',
      whileConfirming: () => {
        const fail = () => {
          throw new Error('forced')
        }
        db.workouts.hook('creating', fail)
        return () => db.workouts.hook('creating').unsubscribe(fail)
      },
      title: "Couldn't restore this backup",
      text: "Your data wasn't changed.",
    },
    {
      name: 'a workout was started after the preview opened',
      whileConfirming: async () => {
        await db.workouts.add(IN_PROGRESS)
        return () => db.workouts.delete(IN_PROGRESS.id)
      },
      title: 'Finish or discard your workout first',
      text: 'Your current workout is still open.',
    },
    {
      name: 'an exercise was added after the preview opened',
      whileConfirming: async () => {
        await addOwnData()
        return () => {}
      },
      title: 'Your data changed',
      text: 'Something on this phone changed after you opened this backup. Choose the file again to continue.',
    },
  ])('says why it replaced nothing when $name, and starts over', async ({ whileConfirming, title, text }) => {
    await addOwnData()
    const user = userEvent.setup()
    renderDataPage()
    await pickFile(user, backupFile())
    await saveSafetyCopy(user)
    const confirm = await findSheet(CONFIRM)
    const undo = await whileConfirming()
    const before = await readDatabase()

    await user.click(button(confirm, 'Replace my data'))

    const notice = await screen.findByRole('alert')
    expect(notice).toHaveTextContent(title)
    expect(notice).toHaveTextContent(text)
    await sheetsGone()
    expect(await readDatabase()).toEqual(before)

    await undo()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(await findRestoreRow()).toHaveFocus()
    await pickFile(user, backupFile())
    expect(button(await findSheet(PROTECT), 'Export backup')).toBeEnabled()
  })
})

describe('Restore from backup on a clean phone', () => {
  it('previews the export date and live counts at once, and Cancel changes nothing', async () => {
    const deleted = { deletedAt: 3 }
    const file = backupFile((contents) => {
      // The launch file has 6 live sets, 4 finished workouts and 1 live row of the rest.
      for (let i = 0; i < 1228; i += 1) addCopy(contents, 'sets', 's0', { id: `more${i}` })
      for (const [id, isArchived] of [['p2', false], ['p3', true]] as const) {
        addCopy(contents, 'programs', 'block', { id, isActive: false, isArchived })
        addCopy(contents, 'programDays', 'a', { id: `${id}-day`, programId: id })
      }
      addCopy(contents, 'customExercises', 'row', { id: 'c2' })
      addCopy(contents, 'customExercises', 'row', { id: 'c3', ...deleted })
      for (let i = 0; i < 4; i += 1) addCopy(contents, 'bodyMetrics', 'mass', { id: `b${i}` })
      addCopy(contents, 'bodyMetrics', 'mass', { id: 'gone', ...deleted })
      addCopy(contents, 'photos', 'front', { id: 'gone', ...deleted })
      addCopy(contents, 'workouts', 'w0', { id: 'gone', ...deleted })
      addCopy(contents, 'workouts', 'w0', { id: 'dropped', status: 'discarded' })
      addCopy(contents, 'workoutExercises', 'e0', { id: 'dropped', workoutId: 'dropped' })
    })
    const user = userEvent.setup()
    renderDataPage()
    await findRestoreRow()
    const before = await readDatabase()

    await pickFile(user, file)

    const confirm = await findSheet(CONFIRM)
    expect(confirm).toHaveAccessibleDescription(
      'Dec 22, 2026 at 9:14 PM. This replaces all data on this phone.',
    )
    const text = (role: string) =>
      within(confirm)
        .getAllByRole(role)
        .map((element) => element.textContent)
    expect(text('term')).toEqual([
      'Programs',
      'Workouts',
      'Sets',
      'Custom exercises',
      'Body metrics',
      'Photos',
    ])
    expect(text('definition')).toEqual(['3', '4', '1,234', '2', '5', '1'])

    await user.click(button(confirm, 'Cancel'))

    await sheetsGone()
    expect(await readDatabase()).toEqual(before)
  })

  it.each([
    {
      name: 'a file that is not a backup',
      contents: () => 'not a backup',
      title: "Can't restore this copy",
      text: "This file isn't a Ledger backup.",
    },
    {
      name: 'a damaged backup',
      contents: () => JSON.stringify(backup((file) => file.tables.sets.push(file.tables.sets[0]))),
      title: "Can't restore this copy",
      text: 'This copy is damaged. Choose an older one or a backup file.',
    },
    {
      name: 'a backup from a newer version',
      contents: () => JSON.stringify({ ...backup(), schemaVersion: 2 }),
      title: 'Update Ledger first',
      text: 'A newer version of Ledger created this backup.',
    },
  ])('refuses $name with its reason, no preview and no change', async ({ contents, title, text }) => {
    const user = userEvent.setup()
    renderDataPage()
    await findRestoreRow()
    const before = await readDatabase()

    await pickFile(user, asFile(contents()))

    const notice = await screen.findByRole('alert')
    expect(notice).toHaveTextContent(title)
    expect(notice).toHaveTextContent(text)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await readDatabase()).toEqual(before)
  })

  it('opens no file picker while a workout is in progress', async () => {
    await db.workouts.add(IN_PROGRESS)
    const user = userEvent.setup()
    renderDataPage()
    await screen.findByRole('link', { name: 'Open workout, Leg day' })

    expect(await tapRestoreRow(user)).toBe(false)

    const notice = await screen.findByRole('alert')
    expect(notice).toHaveTextContent('Finish or discard your workout first')
    expect(notice).toHaveTextContent('Your current workout is still open.')
  })
})
