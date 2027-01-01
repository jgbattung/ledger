import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '@/App'
import { parseBackup, serializeBackup } from '@/db/backup/backupFile'
import { db } from '@/db/ledger'
import { dataTransfer, sets, settings, workouts } from '@/db/repos'
import { resetDb } from '@/db/test-utils'
import { useSessionStore } from '@/stores/sessionStore'
import { resetAndHydrateCustomExercises } from '@/test/customExercises'
import { storeLayout, widgetTitles } from '@/test/dashboardLayout'
import { in2026, seedFinishedWorkout } from '@/test/finishedWorkouts'

/** The stored layout and the optional widgets, driven through the app's own routes. */

const BENCH = 'barbell-bench-press'
const exercise = (exerciseId: string, source = 'db') => ({
  type: 'exercise',
  exerciseRef: { source, exerciseId },
})

const findWidget = async (name: string) => within(await screen.findByRole('region', { name }))
const map = (widget: Awaited<ReturnType<typeof findWidget>>) => widget.getByRole('img')
const heatOf = (muscle: string) =>
  screen
    .getByRole('region', { name: 'Muscles trained' })
    .querySelector(`[data-muscle="${muscle}"]`)
    ?.getAttribute('data-heat')
const chart = () => screen.queryByRole('img', { name: /^e1RM in / })

beforeEach(async () => {
  // Fakes only the clock reading, so timers and Dexie keep running. Thursday; the week starts on 21 December.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(in2026(12, 24, 20))
  await resetDb()
  await resetAndHydrateCustomExercises()
  useSessionStore.getState().reset()
  window.history.pushState({}, '', '/')
})

afterEach(() => {
  vi.useRealTimers()
  window.history.pushState({}, '', '/')
})

it('the Dashboard shows the stored widgets in order, without unknown, incomplete or repeated ones', async () => {
  await storeLayout([
    { type: 'records' },
    { type: 'nope' },
    { type: 'exercise' },
    exercise(BENCH, 'web'),
    null,
    { type: 'consistency' },
    { type: 'records' },
    exercise(BENCH),
    exercise('barbell-squat'),
    { type: 'muscles' },
  ])
  render(<App />)

  await waitFor(() =>
    expect(widgetTitles()).toEqual([
      'Recent records',
      'Consistency',
      'Barbell Bench Press',
      'Muscles trained',
    ]),
  )
})

describe('Muscles trained', () => {
  it('averages the last 4 full weeks, leaving out older weeks and the current one', async () => {
    await storeLayout([{ type: 'muscles' }])
    await seedFinishedWorkout(in2026(11, 10), { [BENCH]: 40 })
    await seedFinishedWorkout(in2026(11, 24), { 'barbell-squat': 22 })
    await seedFinishedWorkout(in2026(12, 8), { [BENCH]: 6, 'cable-lateral-raise': 41 })
    await seedFinishedWorkout(in2026(12, 15), { [BENCH]: 4 })
    await seedFinishedWorkout(in2026(12, 22), { [BENCH]: 1, 'barbell-curl': 30 })
    render(<App />)

    const widget = await findWidget('Muscles trained')
    expect(map(widget)).toHaveAccessibleName(/^Average sets a week, last 4 full weeks/)
    expect(map(widget)).toHaveAccessibleName(/chest:? 2\.5\b/i)
    expect(map(widget)).toHaveAccessibleName(/quads:? 5\.5\b/i)
    expect(map(widget)).toHaveAccessibleName(/side delts:? 10\.3\b/i)
    expect(map(widget)).not.toHaveAccessibleName(/biceps/i)
    expect(['chest', 'quads', 'side delts'].map(heatOf)).toEqual(['1', '2', '3'])
    expect(widget.getByText('10+ sets a week')).toBeInTheDocument()
    expect(widget.getByRole('link', { name: 'Muscles trained' })).toHaveAttribute('href', '/levels')
  })

  it('counts the sets so far in the first week', async () => {
    await storeLayout([{ type: 'muscles' }])
    await seedFinishedWorkout(in2026(12, 21), { [BENCH]: 5 })
    await seedFinishedWorkout(in2026(12, 23), { [BENCH]: 2, 'barbell-curl': 1 })
    render(<App />)

    const widget = await findWidget('Muscles trained')
    expect(map(widget)).toHaveAccessibleName(/^Sets so far this week/)
    expect(map(widget)).toHaveAccessibleName(/chest:? 7(?!\d|\.\d)/i)
    expect(map(widget)).toHaveAccessibleName(/biceps:? 1(?!\d|\.\d)/i)
    expect(['chest', 'biceps'].map(heatOf)).toEqual(['2', '1'])
    expect(widget.getByText('10+ sets this week')).toBeInTheDocument()
  })
})

it('Recent workouts lists the last three, newest first, each opening its workout', async () => {
  await storeLayout([{ type: 'recent' }])
  await seedFinishedWorkout(in2026(12, 1), { [BENCH]: 9 })
  await seedFinishedWorkout(in2026(12, 8), { [BENCH]: 6 })
  await seedFinishedWorkout(in2026(12, 15), { [BENCH]: 4, 'barbell-squat': 3 })
  await seedFinishedWorkout(in2026(12, 22), { [BENCH]: 1 })
  await db.workouts.update(`w${in2026(12, 22)}`, { name: 'Upper' })
  render(<App />)

  const widget = await findWidget('Recent workouts')
  const [title, ...rows] = widget.getAllByRole('link')
  expect(title).toHaveAttribute('href', '/history')
  expect(rows.map((row) => row.getAttribute('href'))).toEqual([
    `/workouts/w${in2026(12, 22)}`,
    `/workouts/w${in2026(12, 15)}`,
    `/workouts/w${in2026(12, 8)}`,
  ])
  expect(rows[0]).toHaveTextContent(/^Upper\s*Tue 22 Dec · 1 set$/)
  expect(rows[1]).toHaveTextContent(/^Workout\s*Tue 15 Dec · 7 sets$/)
  expect(rows[2]).toHaveTextContent(/^Workout\s*Tue 8 Dec · 6 sets$/)
})

describe('Exercise progress', () => {
  it.each([
    { unit: 'kg' as const, latest: '118.4 kg', values: 'First 74.0, best 123.3, latest 118.4.' },
    { unit: 'lb' as const, latest: '261.0 lb', values: 'First 163.1, best 271.9, latest 261.0.' },
  ])('shows the latest e1RM and its trend in $unit', async ({ unit, latest, values }) => {
    await storeLayout([exercise(BENCH)])
    await settings.update({ unit })
    await seedFinishedWorkout(in2026(11, 10), { [BENCH]: 1 }, { weight: 60, reps: 6 })
    await seedFinishedWorkout(in2026(12, 8), { [BENCH]: 1 }, { weight: 100, reps: 6 })
    await seedFinishedWorkout(in2026(12, 22), { [BENCH]: 1 }, { weight: 96, reps: 6 })
    await seedFinishedWorkout(in2026(12, 23), { 'barbell-squat': 1 }, { weight: 150, reps: 6 })
    render(<App />)

    const widget = await findWidget('Barbell Bench Press')
    expect(screen.getByRole('region', { name: 'Barbell Bench Press' })).toHaveTextContent(
      `Top set e1RM ${latest}`,
    )
    expect(chart()).toHaveAccessibleName(
      `e1RM in ${unit} over 3 sessions, 10 Nov to 22 Dec. ${values}`,
    )
    expect(widget.getByRole('link', { name: 'Barbell Bench Press' })).toHaveAttribute(
      'href',
      `/exercises/db/${BENCH}?tab=progress&mode=e1rm`,
    )
  })

  it.each([
    {
      state: 'no session has an e1RM',
      load: { weight: 0, reps: 10 },
      text: 'No e1RM for this exercise. It needs a weighted set of 12 reps or fewer.',
    },
    {
      state: 'there is one session',
      load: { weight: 100, reps: 6 },
      text: /Top set e1RM 123\.3 kg\s*Charts start with your second session\./,
    },
  ])('says why there is no chart when $state', async ({ load, text }) => {
    await storeLayout([exercise(BENCH)])
    await seedFinishedWorkout(in2026(12, 8), { [BENCH]: 1 }, load)
    render(<App />)

    await findWidget('Barbell Bench Press')
    expect(screen.getByRole('region', { name: 'Barbell Bench Press' })).toHaveTextContent(text)
    expect(chart()).toBeNull()
  })

  it('keeps the name and chart of a deleted custom exercise', async () => {
    await db.customExercises.put({
      id: 'zercher',
      name: 'Zercher Carry',
      primaryMuscles: ['quads'],
      secondaryMuscles: [],
      createdAt: 1,
      updatedAt: 1,
      deletedAt: 9,
    })
    await resetAndHydrateCustomExercises()
    await storeLayout([exercise('zercher', 'custom')])
    await seedFinishedWorkout(in2026(12, 8), { [BENCH]: 1 }, { weight: 60, reps: 6 })
    await seedFinishedWorkout(in2026(12, 15), { [BENCH]: 1 }, { weight: 90, reps: 6 })
    await db.workoutExercises
      .toCollection()
      .modify({ exerciseRef: { source: 'custom', exerciseId: 'zercher' } })
    render(<App />)

    await findWidget('Zercher Carry')
    expect(chart()).toHaveAccessibleName(
      'e1RM in kg over 2 sessions, 8 Dec to 15 Dec. First 74.0, best 111.0, latest 111.0.',
    )
  })

  it('names a missing exercise "Custom exercise" and shows no chart, even with logged sets', async () => {
    await storeLayout([exercise('gone', 'custom')])
    await seedFinishedWorkout(in2026(12, 8), { [BENCH]: 1 }, { weight: 60, reps: 6 })
    await seedFinishedWorkout(in2026(12, 15), { [BENCH]: 1 }, { weight: 90, reps: 6 })
    await db.workoutExercises
      .toCollection()
      .modify({ exerciseRef: { source: 'custom', exerciseId: 'gone' } })
    render(<App />)

    const widget = await findWidget('Custom exercise')
    expect(
      widget.getByText('This exercise was not found. Choose another in Customize.'),
    ).toBeInTheDocument()
    expect(widget.queryByRole('link')).toBeNull()
    expect(chart()).toBeNull()
  })
})

describe('Bodyweight', () => {
  const NOW = in2026(12, 24, 20)
  const HOUR = 3_600_000
  const CUTOFF = NOW - 90 * 24 * HOUR
  const LATEST = { value: 78.4, measuredAt: in2026(12, 24, 7) }

  const weigh = (...entries: { value: number; measuredAt: number }[]) =>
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
  const trend = () => screen.queryByRole('img', { name: /^Bodyweight in / })

  it.each([
    { unit: 'kg' as const, latest: '78.4 kg', values: 'First 80, lowest 77, highest 80, latest 78.4.' },
    { unit: 'lb' as const, latest: '172.8 lb', values: 'First 176.4, lowest 169.8, highest 176.4, latest 172.8.' },
  ])('shows the latest entry and charts the last 90 days, to the millisecond, in $unit', async ({ unit, latest, values }) => {
    await storeLayout([{ type: 'bodyweight' }])
    await settings.update({ unit })
    await weigh(
      { value: 90, measuredAt: CUTOFF - 1 },
      { value: 80, measuredAt: CUTOFF },
      { value: 77, measuredAt: in2026(11, 10) },
      LATEST,
    )
    render(<App />)

    const widget = await findWidget('Bodyweight')
    expect(screen.getByRole('region', { name: 'Bodyweight' })).toHaveTextContent(
      `${latest} Thu 24 Dec`,
    )
    expect(trend()).toHaveAccessibleName(
      `Bodyweight in ${unit}, 3 entries, 25 Sep 2026 to 24 Dec 2026. ${values}`,
    )
    expect(widget.getByRole('link', { name: 'Bodyweight' })).toHaveAttribute(
      'href',
      '/more/bodyweight',
    )
  })

  it.each([
    {
      state: 'one entry is in the last 90 days',
      entries: [{ value: 90, measuredAt: CUTOFF - 1 }, LATEST],
      text: /^Bodyweight\s*78\.4 kg\s*Thu 24 Dec\s*Log another entry to see your trend\.$/,
    },
    {
      state: 'every entry is older than 90 days',
      entries: [
        { value: 90, measuredAt: in2026(9, 1) },
        { value: 81, measuredAt: CUTOFF - 1 },
      ],
      text: /^Bodyweight\s*81 kg\s*Fri 25 Sep\s*No entries in the last 3 months\.$/,
    },
    {
      state: 'there are no entries',
      entries: [],
      text: /^Bodyweight\s*Log your bodyweight and your trend shows up here\.$/,
    },
  ])('says why there is no chart when $state', async ({ entries, text }) => {
    await storeLayout([{ type: 'bodyweight' }])
    await weigh(...entries)
    render(<App />)

    await findWidget('Bodyweight')
    expect(screen.getByRole('region', { name: 'Bodyweight' })).toHaveTextContent(text)
    expect(trend()).toBeNull()
  })

  it('drops an entry from the open Dashboard once it passes the cutoff', async () => {
    await storeLayout([{ type: 'bodyweight' }])
    await weigh(
      { value: 80, measuredAt: CUTOFF + HOUR },
      { value: 77, measuredAt: in2026(11, 10) },
      LATEST,
    )
    // Timers run only when the test moves the clock, so no async helper of Testing Library works here.
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW })
    const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms))
    render(<App />)
    for (let turn = 0; turn < 500 && !trend(); turn++) {
      await act(() => new Promise<void>((resolve) => setImmediate(resolve)))
      pass(0)
    }

    // Exactly 90 days old.
    pass(HOUR)
    expect(trend()).toHaveAccessibleName(/^Bodyweight in kg, 3 entries, 25 Sep 2026 to /)
    pass(1)
    expect(trend()).toHaveAccessibleName(/^Bodyweight in kg, 2 entries, 10 Nov 2026 to /)
  })

  it('comes back in its place from a backup restored on a clean profile', async () => {
    await storeLayout([{ type: 'records' }, { type: 'bodyweight' }, { type: 'consistency' }])
    await weigh(LATEST)
    const file = await (await serializeBackup(await dataTransfer.exportSnapshot())).text()

    await resetDb()
    const { state } = await dataTransfer.inspectDestination()
    await dataTransfer.restoreSnapshot(parseBackup(file, dataTransfer.schema()), state)
    render(<App />)

    await waitFor(() =>
      expect(widgetTitles()).toEqual(['Recent records', 'Bodyweight', 'Consistency']),
    )
    expect(screen.getByRole('region', { name: 'Bodyweight' })).toHaveTextContent('78.4 kg')
  })
})

it('the optional widgets say what they will show while there is no finished workout', async () => {
  await storeLayout([{ type: 'muscles' }, { type: 'recent' }, exercise(BENCH)])
  render(<App />)

  const muscles = await findWidget('Muscles trained')
  expect(
    muscles.getByText('Finish a workout and the muscles you trained fill in here.'),
  ).toBeInTheDocument()
  expect(muscles.queryByText('Under 5')).toBeNull()
  const recent = await findWidget('Recent workouts')
  expect(recent.getByText('Finish a workout and it shows up here.')).toBeInTheDocument()
  const progress = await findWidget('Barbell Bench Press')
  expect(
    progress.getByText('Log a working set of this exercise and its progress shows up here.'),
  ).toBeInTheDocument()
})

it('the optional widgets follow a workout edited and one removed after a visit', async () => {
  const kept = in2026(12, 1)
  const edited = in2026(12, 8)
  const removed = in2026(12, 15)
  await storeLayout([{ type: 'muscles' }, { type: 'recent' }, exercise(BENCH)])
  await seedFinishedWorkout(kept, { [BENCH]: 3 }, { weight: 60, reps: 6 })
  await seedFinishedWorkout(edited, { [BENCH]: 3 }, { weight: 90, reps: 6 })
  await seedFinishedWorkout(removed, { [BENCH]: 6 }, { weight: 100, reps: 6 })
  render(<App />)
  const user = userEvent.setup()
  const recentLinks = async () =>
    (await findWidget('Recent workouts'))
      .getAllByRole('link')
      .slice(1)
      .map((row) => row.getAttribute('href'))

  expect(await recentLinks()).toEqual([removed, edited, kept].map((at) => `/workouts/w${at}`))
  expect(map(await findWidget('Muscles trained'))).toHaveAccessibleName(/chest:? 4(?!\d|\.\d)/i)
  expect(chart()).toHaveAccessibleName(/latest 123\.3\.$/)

  await user.click(screen.getByRole('link', { name: 'Workout' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Workout' })).toBeInTheDocument()
  await workouts.softDelete(`w${removed}`)
  await sets.patchMany([0, 1, 2].map((n) => [`${BENCH}-${edited}-${n}`, { weight: 96 }]))
  await user.click(screen.getByRole('link', { name: 'Dashboard' }))

  expect(await recentLinks()).toEqual([edited, kept].map((at) => `/workouts/w${at}`))
  expect(map(await findWidget('Muscles trained'))).toHaveAccessibleName(/chest:? 2(?!\d|\.\d)/i)
  expect(chart()).toHaveAccessibleName(/latest 118\.4\.$/)
})
