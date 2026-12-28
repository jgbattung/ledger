import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '@/App'
import { db } from '@/db/ledger'
import { sets, settings, workouts } from '@/db/repos'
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

it('the optional widgets follow a workout edited and one discarded after a visit', async () => {
  const kept = in2026(12, 1)
  const edited = in2026(12, 8)
  const discarded = in2026(12, 15)
  await storeLayout([{ type: 'muscles' }, { type: 'recent' }, exercise(BENCH)])
  await seedFinishedWorkout(kept, { [BENCH]: 3 }, { weight: 60, reps: 6 })
  await seedFinishedWorkout(edited, { [BENCH]: 3 }, { weight: 90, reps: 6 })
  await seedFinishedWorkout(discarded, { [BENCH]: 6 }, { weight: 100, reps: 6 })
  render(<App />)
  const user = userEvent.setup()
  const recentLinks = async () =>
    (await findWidget('Recent workouts'))
      .getAllByRole('link')
      .slice(1)
      .map((row) => row.getAttribute('href'))

  expect(await recentLinks()).toEqual([discarded, edited, kept].map((at) => `/workouts/w${at}`))
  expect(map(await findWidget('Muscles trained'))).toHaveAccessibleName(/chest:? 4(?!\d|\.\d)/i)
  expect(chart()).toHaveAccessibleName(/latest 123\.3\.$/)

  await user.click(screen.getByRole('link', { name: 'Workout' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Workout' })).toBeInTheDocument()
  await workouts.discard(`w${discarded}`)
  await sets.patchMany([0, 1, 2].map((n) => [`${BENCH}-${edited}-${n}`, { weight: 96 }]))
  await user.click(screen.getByRole('link', { name: 'Dashboard' }))

  expect(await recentLinks()).toEqual([edited, kept].map((at) => `/workouts/w${at}`))
  expect(map(await findWidget('Muscles trained'))).toHaveAccessibleName(/chest:? 2(?!\d|\.\d)/i)
  expect(chart()).toHaveAccessibleName(/latest 118\.4\.$/)
})
