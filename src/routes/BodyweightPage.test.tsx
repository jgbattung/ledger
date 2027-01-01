import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import Dexie from 'dexie'
import App from '@/App'
import { db } from '@/db/ledger'
import { settings } from '@/db/repos'
import { resetDb } from '@/db/test-utils'
import type { BodyMetric } from '@/db/types'
import { resetAndHydrateCustomExercises } from '@/test/customExercises'

// Away from UTC on every machine, so reading a typed local time as UTC shows.
process.env.TZ = 'Asia/Manila'

const DAY = 86_400_000
/** Friday 1 January 2027, 7:10 AM local. */
const NOW = new Date(2027, 0, 1, 7, 10).getTime()

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  await resetDb()
  await resetAndHydrateCustomExercises()
  window.history.pushState(null, '', '/')
})

afterEach(() => {
  vi.useRealTimers()
})

type Entry = Pick<BodyMetric, 'value' | 'measuredAt'> & Partial<BodyMetric>

/** Stores entries with the ids e0, e1, ... in the order given. */
const store = (...entries: Entry[]) =>
  db.bodyMetrics.bulkPut(
    entries.map((entry, i) => ({
      id: `e${i}`,
      type: 'bodyweight' as const,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
      ...entry,
    })),
  )

const stored = async () =>
  (await db.bodyMetrics.toArray()).map(({ type, value, measuredAt }) => ({ type, value, measuredAt }))

/** One visit to the page, as after a fresh start of the app. */
async function openPage() {
  window.history.pushState(null, '', '/more/bodyweight')
  const app = render(<App />)
  expect(await screen.findByRole('heading', { level: 1, name: 'Bodyweight' })).toBeVisible()
  return { user: userEvent.setup(), ...app }
}

type User = ReturnType<typeof userEvent.setup>

const rows = () => screen.queryAllByRole('button', { name: /\d (kg|lb)\b/ })

const listed = () => rows().map((row) => /[\d.]+ (kg|lb)/.exec(row.textContent!)?.[0])

/** Waits until the list shows exactly these weights, newest first. */
const expectListed = (...weights: string[]) => waitFor(() => expect(listed()).toEqual(weights))

const chart = () => screen.getByRole('img', { name: /^Bodyweight in/ })

const expectChart = (name: string) => waitFor(() => expect(chart()).toHaveAccessibleName(name))

const range = (name: string) => screen.getByRole('radio', { name })

async function openLog(user: User) {
  await user.click(await screen.findByRole('button', { name: 'Log bodyweight' }))
  return screen.findByRole('dialog', { name: 'Log bodyweight' })
}

async function openEntry(user: User, name: RegExp) {
  await user.click(await screen.findByRole('button', { name }))
  return screen.findByRole('dialog', { name: 'Edit entry' })
}

const field = (sheet: HTMLElement, name: 'Weight' | 'Date' | 'Time') =>
  within(sheet).getByLabelText<HTMLInputElement>(new RegExp(`^${name}`))

async function typeWeight(user: User, sheet: HTMLElement, text: string) {
  await user.clear(field(sheet, 'Weight'))
  if (text) await user.type(field(sheet, 'Weight'), text)
}

const pick = (sheet: HTMLElement, name: 'Date' | 'Time', value: string) =>
  fireEvent.change(field(sheet, name), { target: { value } })

const save = (user: User, sheet: HTMLElement) =>
  user.click(within(sheet).getByRole('button', { name: 'Save' }))

/** Locks the table, so the app's next write waits until `release`. */
function holdWrites() {
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  const done = db.transaction('rw', db.bodyMetrics, () => Dexie.waitFor(gate))
  return async () => {
    release()
    await done
  }
}

const expectClosed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

it('logs an entry at the chosen local date and time, starting from now, and lists it', async () => {
  window.history.pushState(null, '', '/more')
  render(<App />)
  const user = userEvent.setup()
  expect(screen.getByRole('link', { name: 'Bodyweight' })).toBeVisible()
  await user.click(screen.getByRole('link', { name: 'Bodyweight' }))
  expect(await screen.findByText('No entries yet')).toBeVisible()

  const sheet = await openLog(user)
  expect(field(sheet, 'Date')).toHaveValue('2027-01-01')
  expect(field(sheet, 'Time')).toHaveValue('07:10')
  await typeWeight(user, sheet, '78.4')
  pick(sheet, 'Date', '2026-12-24')
  pick(sheet, 'Time', '06:05')
  await save(user, sheet)

  await expectClosed()
  await expectListed('78.4 kg')
  expect(rows()[0]).toHaveTextContent(/Thu 24 Dec\s*6:05 AM/)
  expect(await stored()).toEqual([
    { type: 'bodyweight', value: 78.4, measuredAt: new Date(2026, 11, 24, 6, 5).getTime() },
  ])
})

it('logs from the + button onto the bodyweight page, in a range that shows the entry for this visit only', async () => {
  await store({ value: 78.4, measuredAt: NOW - DAY })
  const { unmount } = render(<App />)
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Quick actions' }))
  const row = screen.getByRole('button', { name: /Log bodyweight/ })
  expect(row).toBeEnabled()
  await user.click(row)
  const sheet = await screen.findByRole('dialog', { name: 'Log bodyweight' })
  await typeWeight(user, sheet, '82')
  pick(sheet, 'Date', '2024-12-20')
  await save(user, sheet)

  expect(await screen.findByRole('heading', { level: 1, name: 'Bodyweight' })).toBeVisible()
  await expectListed('78.4 kg', '82 kg')
  expect(range('All')).toBeChecked()
  expect(await stored()).toHaveLength(2)

  // A reload keeps the history entry, so a saved time left in it would bring All back.
  unmount()
  render(<App />)
  await expectListed('78.4 kg')
  expect(range('3 months')).toBeChecked()
})

it('stores nothing when a log is cancelled', async () => {
  render(<App />)
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Quick actions' }))
  const row = screen.getByRole('button', { name: /Log bodyweight/ })
  expect(row).toBeEnabled()
  await user.click(row)
  const sheet = await screen.findByRole('dialog', { name: 'Log bodyweight' })
  await typeWeight(user, sheet, '78.4')
  await user.click(within(sheet).getByRole('button', { name: 'Close' }))

  await expectClosed()
  expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible()
  expect(await stored()).toEqual([])
})

it('keeps the exact kg value when only the time is edited in lb, also below the lb limit', async () => {
  await settings.update({ unit: 'lb' })
  await store({ value: 20, measuredAt: new Date(2026, 11, 24, 7, 10).getTime() })
  const { user } = await openPage()

  const sheet = await openEntry(user, /44\.1 lb/)
  expect(field(sheet, 'Weight')).toHaveValue('44.1')
  pick(sheet, 'Time', '18:05')
  await save(user, sheet)

  await expectClosed()
  await waitFor(() => expect(rows()[0]).toHaveTextContent(/6:05 PM/))
  expect(await stored()).toEqual([
    { type: 'bodyweight', value: 20, measuredAt: new Date(2026, 11, 24, 18, 5).getTime() },
  ])
})

it('shows a changed weight and a changed date in the list and the chart', async () => {
  await store(
    { value: 79, measuredAt: NOW - 20 * DAY },
    { value: 80, measuredAt: NOW - 10 * DAY },
    { value: 78.4, measuredAt: NOW },
  )
  const { user } = await openPage()
  await expectChart(
    'Bodyweight in kg, 3 entries, 12 Dec 2026 to 1 Jan 2027. First 79, lowest 78.4, highest 80, latest 78.4.',
  )

  let sheet = await openEntry(user, /80 kg/)
  await typeWeight(user, sheet, '85.5')
  await save(user, sheet)
  await expectListed('78.4 kg', '85.5 kg', '79 kg')
  await expectChart(
    'Bodyweight in kg, 3 entries, 12 Dec 2026 to 1 Jan 2027. First 79, lowest 78.4, highest 85.5, latest 78.4.',
  )

  // 15 June is outside 3 months, so the page switches to All to keep showing the entry.
  sheet = await openEntry(user, /85\.5 kg/)
  pick(sheet, 'Date', '2026-06-15')
  await save(user, sheet)
  await expectListed('78.4 kg', '79 kg', '85.5 kg')
  expect(range('All')).toBeChecked()
  await expectChart(
    'Bodyweight in kg, 3 entries, 15 Jun 2026 to 1 Jan 2027. First 85.5, lowest 78.4, highest 85.5, latest 78.4.',
  )

  await user.click(range('3 months'))
  await expectListed('78.4 kg', '79 kg')
  await expectChart(
    'Bodyweight in kg, 2 entries, 12 Dec 2026 to 1 Jan 2027. First 79, lowest 78.4, highest 79, latest 78.4.',
  )
})

it('asks before deleting, then removes only that entry from the list and the chart', async () => {
  await store(
    { value: 79, measuredAt: NOW - 20 * DAY },
    { value: 80, measuredAt: NOW - 10 * DAY },
    { value: 78.4, measuredAt: NOW },
  )
  const { user } = await openPage()
  const live = async () =>
    (await db.bodyMetrics.toArray()).filter((row) => row.deletedAt === null).map((row) => row.id)

  let sheet = await openEntry(user, /80 kg/)
  await user.click(within(sheet).getByRole('button', { name: 'Delete entry' }))
  let confirm = await screen.findByRole('dialog', { name: 'Delete this entry?' })
  expect(confirm).toHaveTextContent('80 kg on Tue 22 Dec, 7:10 AM.')
  await user.click(within(confirm).getByRole('button', { name: 'Keep it' }))
  sheet = await screen.findByRole('dialog', { name: 'Edit entry' })
  expect(await live()).toEqual(['e0', 'e1', 'e2'])

  await user.click(within(sheet).getByRole('button', { name: 'Delete entry' }))
  confirm = await screen.findByRole('dialog', { name: 'Delete this entry?' })
  await user.click(within(confirm).getByRole('button', { name: 'Delete entry' }))
  await expectClosed()
  await expectListed('78.4 kg', '79 kg')
  expect(await live()).toEqual(['e0', 'e2'])
  await expectChart(
    'Bodyweight in kg, 2 entries, 12 Dec 2026 to 1 Jan 2027. First 79, lowest 78.4, highest 79, latest 78.4.',
  )

  sheet = await openEntry(user, /79 kg/)
  await user.click(within(sheet).getByRole('button', { name: 'Delete entry' }))
  confirm = await screen.findByRole('dialog', { name: 'Delete this entry?' })
  await user.click(within(confirm).getByRole('button', { name: 'Delete entry' }))
  expect(await screen.findByText('Log another entry to see your trend.')).toBeVisible()
  await expectListed('78.4 kg')
  expect(screen.queryByRole('img', { name: /^Bodyweight in/ })).toBeNull()
})

it.each([
  {
    unit: 'kg' as const,
    message: 'Enter a weight from 20 to 300 kg.',
    refused: ['', 'abc', '1e2', '78,4', '19.9', '300.1'],
    limits: ['300', '20'],
    kg: [300, 20],
  },
  {
    unit: 'lb' as const,
    message: 'Enter a weight from 45 to 660 lb.',
    refused: ['', 'abc', '44.9', '660.1'],
    limits: ['660', '45'],
    kg: [299.3709642, 20.41165665],
  },
])('refuses a weight outside the $unit limits and stores the limits in kg', async ({
  unit,
  message,
  refused,
  limits,
  kg,
}) => {
  await settings.update({ unit })
  const { user } = await openPage()

  let sheet = await openLog(user)
  for (const text of refused) {
    await typeWeight(user, sheet, text)
    expect(within(sheet).queryByText(message)).toBeNull()
    await save(user, sheet)
    expect(await within(sheet).findByText(message)).toBeVisible()
  }
  expect(await stored()).toEqual([])

  await typeWeight(user, sheet, limits[0])
  await save(user, sheet)
  await expectClosed()
  sheet = await openLog(user)
  await typeWeight(user, sheet, limits[1])
  await save(user, sheet)
  await expectClosed()
  const values = (await stored()).map((row) => row.value).sort((a, b) => b - a)
  expect(values).toHaveLength(2)
  expect(values[0]).toBeCloseTo(kg[0], 8)
  expect(values[1]).toBeCloseTo(kg[1], 8)
})

it.each([
  { when: 'a minute from now', date: '2027-01-01', time: '07:11', message: 'Choose a time that has already passed.' },
  { when: 'before 1970', date: '1969-12-30', time: '12:00', message: 'Choose a valid date and time.' },
  { when: 'without a date', date: '', time: '07:10', message: 'Choose a valid date and time.' },
  { when: 'without a time', date: '2027-01-01', time: '', message: 'Choose a valid date and time.' },
])('refuses an entry $when and stores nothing', async ({ date, time, message }) => {
  const { user } = await openPage()
  const sheet = await openLog(user)
  await typeWeight(user, sheet, '78.4')
  pick(sheet, 'Date', date)
  pick(sheet, 'Time', time)
  await save(user, sheet)

  expect(await within(sheet).findByText(message)).toBeVisible()
  expect(await stored()).toEqual([])
})

it('keeps what was typed when a save fails, and saves it on the next try', async () => {
  const { user } = await openPage()
  const sheet = await openLog(user)
  await typeWeight(user, sheet, '78.4')
  pick(sheet, 'Date', '2026-12-24')
  pick(sheet, 'Time', '06:05')

  const fail = () => {
    throw new Error('disk full')
  }
  db.bodyMetrics.hook('creating', fail)
  try {
    await save(user, sheet)
    expect(await within(sheet).findByText("Couldn't save. Try again.")).toBeVisible()
  } finally {
    db.bodyMetrics.hook('creating').unsubscribe(fail)
  }
  expect(await stored()).toEqual([])
  expect(field(sheet, 'Weight')).toHaveValue('78.4')
  expect(field(sheet, 'Date')).toHaveValue('2026-12-24')
  expect(field(sheet, 'Time')).toHaveValue('06:05')

  await save(user, sheet)
  await expectClosed()
  expect(await stored()).toEqual([
    { type: 'bodyweight', value: 78.4, measuredAt: new Date(2026, 11, 24, 6, 5).getTime() },
  ])
})

it('filters the list, the count and the chart by range, to the millisecond, under the latest weight', async () => {
  await store(
    { value: 78.4, measuredAt: NOW },
    { value: 77, measuredAt: NOW - 30 * DAY },
    { value: 80, measuredAt: NOW - 30 * DAY - 1 },
    { value: 81, measuredAt: NOW - 90 * DAY },
    { value: 82, measuredAt: NOW - 90 * DAY - 1 },
    { value: 83, measuredAt: NOW - 365 * DAY },
    { value: 84, measuredAt: NOW - 365 * DAY - 1 },
    { value: 99, measuredAt: NOW, type: 'custom', customName: 'Waist' },
  )
  const { user } = await openPage()
  const all = ['78.4 kg', '77 kg', '80 kg', '81 kg', '82 kg', '83 kg', '84 kg']

  await expectListed(...all.slice(0, 4))
  expect(range('3 months')).toBeChecked()
  for (const { name, entries, count, chart } of [
    { name: '3 months', entries: 4, count: '4 in the last 3 months', chart: '4 entries, 3 Oct 2026 to 1 Jan 2027. First 81, lowest 77, highest 81' },
    { name: '1 month', entries: 2, count: '2 in the last month', chart: '2 entries, 2 Dec 2026 to 1 Jan 2027. First 77, lowest 77, highest 78.4' },
    { name: '1 year', entries: 6, count: '6 in the last year', chart: '6 entries, 1 Jan 2026 to 1 Jan 2027. First 83, lowest 77, highest 83' },
    { name: 'All', entries: 7, count: '7 in total', chart: '7 entries, 1 Jan 2026 to 1 Jan 2027. First 84, lowest 77, highest 84' },
  ]) {
    await user.click(range(name))
    await expectListed(...all.slice(0, entries))
    expect(screen.getByText(count)).toBeVisible()
    await expectChart(`Bodyweight in kg, ${chart}, latest 78.4.`)
    expect(screen.getByRole('main')).toHaveTextContent(/Bodyweight\s*78\.4 kg\s*Fri 1 Jan/)
  }
})

it('logs a single entry a year old, finds it on a new visit and edits it', async () => {
  const { user, unmount } = await openPage()
  const sheet = await openLog(user)
  await typeWeight(user, sheet, '82')
  pick(sheet, 'Date', '2025-12-20')
  await save(user, sheet)
  await expectListed('82 kg')
  expect(range('All')).toBeChecked()

  unmount()
  await openPage()
  expect(await screen.findByText('No entries in this range.')).toBeVisible()
  expect(range('3 months')).toBeChecked()
  expect(screen.getByRole('main')).toHaveTextContent(/Bodyweight\s*82 kg\s*Sat 20 Dec 2025/)

  await user.click(range('All'))
  const edit = await openEntry(user, /82 kg/)
  await typeWeight(user, edit, '81.5')
  await save(user, edit)
  await expectListed('81.5 kg')
})

it('still lists the last entry, 60 days old, after the others were deleted in the 1 month range', async () => {
  await store({ value: 80, measuredAt: NOW - 60 * DAY }, { value: 78.4, measuredAt: NOW - 10 * DAY })
  const { user } = await openPage()
  await expectListed('78.4 kg', '80 kg')
  await user.click(range('1 month'))
  await expectListed('78.4 kg')

  const sheet = await openEntry(user, /78\.4 kg/)
  await user.click(within(sheet).getByRole('button', { name: 'Delete entry' }))
  const confirm = await screen.findByRole('dialog', { name: 'Delete this entry?' })
  await user.click(within(confirm).getByRole('button', { name: 'Delete entry' }))
  await expectListed('80 kg')
})

it('locks a log while its save runs, and unlocks it with the submitted values when the save fails', async () => {
  const { user } = await openPage()
  const sheet = await openLog(user)
  await typeWeight(user, sheet, '78.4')
  pick(sheet, 'Date', '2026-12-24')

  const fail = vi.fn(() => {
    throw new Error('disk full')
  })
  db.bodyMetrics.hook('creating', fail)
  const release = holdWrites()
  try {
    await save(user, sheet)
    await user.type(field(sheet, 'Weight'), '9')
    pick(sheet, 'Date', '2026-12-25')
    pick(sheet, 'Time', '05:00')
    await user.keyboard('{Escape}')
    await user.click(within(sheet).getByRole('button', { name: 'Close' }))
    await save(user, sheet)

    expect(fail).not.toHaveBeenCalled()

    await release()
    expect(await within(sheet).findByText("Couldn't save. Try again.")).toBeVisible()
    expect(fail).toHaveBeenCalledOnce()
  } finally {
    await release()
    db.bodyMetrics.hook('creating').unsubscribe(fail)
  }
  expect(screen.getByRole('dialog', { name: 'Log bodyweight' })).toBeVisible()
  expect(field(sheet, 'Weight')).toHaveValue('78.4')
  expect(field(sheet, 'Date')).toHaveValue('2026-12-24')
  expect(field(sheet, 'Time')).toHaveValue('07:10')
  expect(await stored()).toEqual([])

  await typeWeight(user, sheet, '79')
  await save(user, sheet)
  await expectClosed()
  expect(await stored()).toEqual([
    { type: 'bodyweight', value: 79, measuredAt: new Date(2026, 11, 24, 7, 10).getTime() },
  ])
})

it('locks an edit while its save runs, and closes it once the submitted values are stored', async () => {
  await store({ value: 80, measuredAt: NOW - DAY })
  const { user } = await openPage()
  const sheet = await openEntry(user, /80 kg/)
  await typeWeight(user, sheet, '78.4')

  const release = holdWrites()
  try {
    await save(user, sheet)
    await user.type(field(sheet, 'Weight'), '9')
    await user.click(within(sheet).getByRole('button', { name: 'Delete entry' }))
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog', { name: 'Edit entry' })).toBeVisible()
    expect(field(sheet, 'Weight')).toHaveValue('78.4')
  } finally {
    await release()
  }

  await expectClosed()
  await expectListed('78.4 kg')
  expect(await stored()).toEqual([{ type: 'bodyweight', value: 78.4, measuredAt: NOW - DAY }])
})

/**
 * From here the page's timers run only when the test moves the clock. Testing
 * Library's async helpers need a running `setTimeout`, so do not use them after this.
 */
const fakeTimers = () =>
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW })

const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms))

it('drops an entry from the open page once it passes the cutoff', async () => {
  await store(
    { value: 80, measuredAt: NOW - DAY },
    { value: 79, measuredAt: NOW - 3_600_000 },
    { value: 78.4, measuredAt: NOW },
  )
  await openPage()
  await expectListed('78.4 kg', '79 kg', '80 kg')
  fakeTimers()
  fireEvent.click(range('1 month'))

  // Exactly 30 days old, after a wait longer than one browser timer can hold.
  pass(29 * DAY)
  expect(listed()).toEqual(['78.4 kg', '79 kg', '80 kg'])
  expect(screen.getByText('3 in the last month')).toBeVisible()

  pass(1)
  expect(listed()).toEqual(['78.4 kg', '79 kg'])
  expect(screen.getByText('2 in the last month')).toBeVisible()
  expect(chart()).toHaveAccessibleName(
    'Bodyweight in kg, 2 entries, 1 Jan 2027 to 1 Jan 2027. First 79, lowest 78.4, highest 79, latest 78.4.',
  )
})

it('drops an entry that passed the cutoff while the app was hidden', async () => {
  await store({ value: 80, measuredAt: NOW - 89 * DAY }, { value: 78.4, measuredAt: NOW })
  await openPage()
  await expectListed('78.4 kg', '80 kg')

  // The phone slept: the clock moved on, and the page's timer still has a day to wait.
  vi.setSystemTime(NOW + 2 * DAY)
  fireEvent(document, new Event('visibilitychange'))
  await expectListed('78.4 kg')
  expect(screen.getByText('1 in the last 3 months')).toBeVisible()
  expect(screen.getByText('Log another entry to see your trend.')).toBeVisible()
  expect(screen.queryByRole('img', { name: /^Bodyweight in/ })).toBeNull()
})

it('brings the range control back when a lone entry passes 90 days on the open page', async () => {
  await store({ value: 80, measuredAt: NOW - 90 * DAY })
  window.history.pushState(null, '', '/more/bodyweight')
  fakeTimers()
  render(<App />)
  for (let turn = 0; turn < 500 && listed().length === 0; turn++) {
    await act(() => new Promise<void>((resolve) => setImmediate(resolve)))
    pass(0)
  }
  expect(listed()).toEqual(['80 kg'])
  expect(screen.queryByRole('radio')).toBeNull()

  pass(1)
  expect(range('3 months')).toBeChecked()
  expect(screen.getByText('No entries in this range.')).toBeVisible()
  expect(listed()).toEqual([])
  fireEvent.click(range('All'))
  expect(listed()).toEqual(['80 kg'])
})

it('names the year of an entry from another calendar year in All, in its row, the last entry hint and the delete confirm', async () => {
  await store(
    { value: 80, measuredAt: NOW - 20 * DAY },
    { value: 78.4, measuredAt: new Date(2026, 11, 24, 7, 10).getTime() },
  )
  const { user } = await openPage()
  await expectListed('78.4 kg', '80 kg')
  await user.click(range('All'))
  expect(rows()[0]).toHaveTextContent(/Thu 24 Dec 2026/)

  const log = await openLog(user)
  expect(await within(log).findByText('Last: 78.4 kg on Thu 24 Dec 2026')).toBeVisible()
  await user.click(within(log).getByRole('button', { name: 'Close' }))
  await expectClosed()

  const sheet = await openEntry(user, /78\.4 kg/)
  await user.click(within(sheet).getByRole('button', { name: 'Delete entry' }))
  expect(await screen.findByRole('dialog', { name: 'Delete this entry?' })).toHaveTextContent(
    '78.4 kg on Thu 24 Dec 2026, 7:10 AM.',
  )
})
