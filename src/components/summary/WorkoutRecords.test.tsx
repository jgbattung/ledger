import { act, render, screen, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { sets, settings, workoutExercises, workouts } from '@/db/repos'
import { resetDb } from '@/db/test-utils'
import { SettingsProvider } from '@/settings/SettingsProvider'
import { WorkoutRecords } from './WorkoutRecords'

async function log(day: number, entries: [string, number, number][]) {
  const startedAt = new Date(2020, 10, day, 12).getTime()
  const workout = await workouts.create({ name: 'Push', status: 'finished', startedAt, finishedAt: startedAt })
  for (const [orderIndex, [exerciseId, weight, reps]] of entries.entries()) {
    const exercise = await workoutExercises.create({
      workoutId: workout.id, orderIndex, exerciseRef: { source: 'db', exerciseId },
    })
    await sets.create({
      workoutExerciseId: exercise.id, orderIndex: 0, type: 'working', weight, reps,
      rir: 0, rirIsPlus: false, completedAt: startedAt,
    })
  }
  return (await workouts.loadSession(workout.id))!
}

beforeEach(resetDb)

it('groups lb record lines in workout order and reads each set before its gain', async () => {
  const bench = 'barbell-bench-press'
  const raise = 'cable-lateral-raise'
  await log(14, [[bench, 100, 5], [raise, 10, 1]])
  const today = await log(15, [[raise, 12.5, 1], [bench, 105, 5], [raise, 10, 1]])
  await settings.getOrInit()
  await settings.update({ unit: 'lb' })
  render(<WorkoutRecords session={today} />, { wrapper: SettingsProvider })
  const section = within(await screen.findByRole('region', { name: /New records\s*4/ }))
  expect(section.getAllByRole('heading', { level: 3 }).map(h => h.textContent)).toEqual([
    'Cable Lateral Raise', 'Barbell Bench Press',
  ])
  for (const [name, repLabel, current, gain, previous] of [
    ['Cable Lateral Raise', 'Best for 1 rep', '27.6 lb × 1', '+5.5 lb', '22 lb × 1'],
    ['Barbell Bench Press', 'Best for 5 reps', '231.5 lb × 5', '+11 lb', '220.5 lb × 5'],
  ]) {
    const card = section.getByRole('heading', { name }).parentElement!.parentElement!
    const rows = within(card).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    for (const [index, label] of ['Heaviest weight', repLabel].entries()) {
      const row = within(rows[index])
      expect(row.getByText(label)).toBeVisible()
      expect(row.getByText(current)).toBeVisible()
      expect(row.getByText(gain)).toBeVisible()
      expect(row.getByText('vs before')).toBeVisible()
      expect(row.getByText('Previous best ' + previous + ' · 14 Nov 2020')).toBeVisible()
      const text = rows[index].textContent!
      expect.soft(text.indexOf(current)).toBeLessThan(text.indexOf(gain))
    }
  }
})

it('clears old cards when switching to a workout with no records and stays empty once loaded', async () => {
  const bench = 'barbell-bench-press'
  const first = await log(14, [[bench, 100, 5]])
  const today = await log(15, [[bench, 105, 5]])
  const { container, rerender } = render(<WorkoutRecords session={today} />, { wrapper: SettingsProvider })
  await screen.findByRole('region', { name: /New records/ })
  // Calls through to the real read; the spy only tells us when it has finished.
  const read = vi.spyOn(workouts, 'historyForExercises')
  rerender(<WorkoutRecords session={first} />)
  expect(container).toBeEmptyDOMElement()
  expect(read).toHaveBeenCalledOnce()
  await act(async () => { await read.mock.results[0].value })
  read.mockRestore()
  expect(container).toBeEmptyDOMElement()
})
