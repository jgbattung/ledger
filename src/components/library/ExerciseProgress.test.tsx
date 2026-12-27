import { beforeEach, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { sets, settings, workoutExercises, workouts } from '@/db/repos'
import type { Set as SetRecord } from '@/db/types'
import { resetDb } from '@/db/test-utils'
import { ExerciseDetailPage } from '@/routes/ExerciseDetailPage'
import { SettingsProvider } from '@/settings/SettingsProvider'

const NO_E1RM = 'No e1RM for this exercise. It needs a weighted set of 12 reps or fewer.'
const ONE_SESSION = 'Charts start with your second session.'

type Logged = [weight: number, reps: number, fields?: Partial<SetRecord>]

/** One finished workout with these sets of `exerciseId`: working, checked and RIR 1 unless `fields` says otherwise. */
async function log(exerciseId: string, day: number, logged: Logged[]) {
  const startedAt = new Date(2026, 10, day, 12).getTime()
  const workout = await workouts.create({ name: 'Day', status: 'finished', startedAt, finishedAt: startedAt })
  const exercise = await workoutExercises.create({
    workoutId: workout.id, orderIndex: 0, exerciseRef: { source: 'db', exerciseId },
  })
  for (const [orderIndex, [weight, reps, fields]] of logged.entries()) {
    await sets.create({
      workoutExerciseId: exercise.id, orderIndex, type: 'working', weight, reps,
      rir: 1, rirIsPlus: false, completedAt: startedAt, ...fields,
    })
  }
}

/** Opens the Progress tab fresh, as a page load at that address does. */
function openProgress(exerciseId: string, query = '') {
  cleanup()
  const router = createMemoryRouter(
    [{ path: '/exercises/:source/:exerciseId', element: <ExerciseDetailPage /> }],
    { initialEntries: [`/exercises/db/${exerciseId}?tab=progress${query}`] },
  )
  render(<RouterProvider router={router} />, { wrapper: SettingsProvider })
  return router
}

beforeEach(resetDb)

it('shows e1RM, set weights and volume in pounds, with captions that say so', async () => {
  await settings.getOrInit()
  await settings.update({ unit: 'lb' })
  await log('barbell-bench-press', 1, [[100, 5], [80, 10]])
  await log('barbell-bench-press', 8, [[110, 5], [80, 10]])
  await log('barbell-bench-press', 15, [[105, 5]])

  for (const { mode, caption, values } of [
    {
      mode: 'e1rm',
      caption: 'Estimated from the top set and its RIR, lb',
      values: [/\b264\.6\b/, /\b291\.0\b/, /\b277\.8\b/],
    },
    {
      mode: 'all',
      caption: 'Every working set, weight in lb. Top sets are highlighted.',
      values: [/\b242\.5\b/],
    },
    {
      mode: 'volume',
      caption: 'Weight × reps for all working sets, lb per session',
      values: [/\b2,?866\b/, /\b2,?976\b/, /\b1,?157\b/],
    },
  ]) {
    openProgress('barbell-bench-press', `&mode=${mode}`)
    expect(await screen.findByText(caption)).toBeVisible()
    const chart = screen.getByRole('img')
    for (const value of values) expect(chart).toHaveAccessibleName(value)
  }
})

it('leaves warm-ups and unchecked sets out of every mode', async () => {
  await log('barbell-bench-press', 1, [
    [200, 5, { type: 'warmup' }],
    [300, 5, { completedAt: undefined }],
    [100, 5],
  ])
  await log('barbell-bench-press', 8, [[110, 5]])

  for (const { mode, values } of [
    { mode: 'e1rm', values: [/\b120\.0\b/, /\b132\.0\b/] },
    { mode: 'all', values: [/\b2 (\w+ )?sets\b/, /\b110\b/] },
    { mode: 'volume', values: [/\b500\b/, /\b550\b/] },
  ]) {
    openProgress('barbell-bench-press', `&mode=${mode}`)
    const chart = await screen.findByRole('img')
    for (const value of values) expect(chart).toHaveAccessibleName(value)
  }
})

it('says in e1RM mode that no session has an e1RM, before saying there is only one session', async () => {
  for (const day of [1, 8]) {
    await log('barbell-bench-press', day, [[60, 15]])
    openProgress('barbell-bench-press', '&mode=e1rm')
    expect(await screen.findByText(NO_E1RM)).toBeVisible()
    expect(screen.queryByText(ONE_SESSION)).toBeNull()
    expect(screen.queryByRole('img')).toBeNull()
  }
})

it('says in every mode that charts start with the second session', async () => {
  await log('barbell-bench-press', 1, [[100, 5], [100, 4]])
  for (const query of ['', '&mode=e1rm', '&mode=all', '&mode=volume']) {
    openProgress('barbell-bench-press', query)
    expect(await screen.findByText(ONE_SESSION)).toBeVisible()
    expect(screen.queryByRole('img')).toBeNull()
  }
})

it('captions a bodyweight exercise in reps until one weighted set is logged', async () => {
  await log('pull-up', 1, [[0, 8], [0, 7]])
  await log('pull-up', 8, [[0, 9]])
  for (const [mode, caption] of [
    ['e1rm', 'Estimated from the top set and its RIR'],
    ['all', 'Every working set, in reps. Top sets are highlighted.'],
    ['volume', 'Total reps for all working sets, per session'],
  ]) {
    openProgress('pull-up', `&mode=${mode}`)
    expect(await screen.findByText(caption)).toBeVisible()
  }

  await log('pull-up', 15, [[0, 9], [10, 5]])
  for (const [mode, caption] of [
    ['e1rm', 'Estimated from the top set and its RIR, kg'],
    ['all', 'Every working set, weight in kg. Top sets are highlighted.'],
    ['volume', 'Weight × reps for all working sets, kg per session'],
  ]) {
    openProgress('pull-up', `&mode=${mode}`)
    expect(await screen.findByText(caption)).toBeVisible()
  }
})

it('opens on Top set, offers the four modes in order and keeps the chosen one after a reload', async () => {
  await log('barbell-bench-press', 1, [[100, 5]])
  await log('barbell-bench-press', 8, [[110, 5]])
  const router = openProgress('barbell-bench-press')

  const chart = await screen.findByRole('radiogroup', { name: 'Chart' })
  expect(within(chart).getAllByRole('radio').map((option) => option.textContent)).toEqual([
    'Top set', 'e1RM', 'All sets', 'Volume',
  ])
  expect(within(chart).getByRole('radio', { checked: true })).toHaveTextContent('Top set')
  expect(screen.getByText('First working set of each session')).toBeVisible()
  expect(screen.getByRole('img')).toHaveAccessibleName(/weight and reps/)

  await userEvent.click(within(chart).getByRole('radio', { name: 'All sets' }))
  await waitFor(() => expect(router.state.location.search).toContain('mode='))
  openProgress('barbell-bench-press', router.state.location.search.replace('?tab=progress', ''))
  expect(await screen.findByRole('radio', { name: 'All sets' })).toBeChecked()
  expect(screen.getByText('Every working set, weight in kg. Top sets are highlighted.')).toBeVisible()
})
