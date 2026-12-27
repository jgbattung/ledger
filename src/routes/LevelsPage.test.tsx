import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '@/App'
import { ALL_MUSCLES } from '@/components/library/muscleGroups'
import { sets } from '@/db/repos'
import { resetDb } from '@/db/test-utils'
import { resetAndHydrateCustomExercises } from '@/test/customExercises'
import { in2026, seedFinishedWorkout } from '@/test/finishedWorkouts'

/** The By muscle rows as shown: name and number, top to bottom. */
const muscleRows = () =>
  [...document.querySelectorAll('a[href^="/levels/muscles/"]')]
    .filter((link) => !link.closest('[role="group"]'))
    .map((link) => link.textContent)

/** The heat step of every shaded muscle on the map. */
const shaded = () =>
  Object.fromEntries(
    [...document.querySelectorAll('[data-muscle]')]
      .map((region) => [region.getAttribute('data-muscle'), region.getAttribute('data-heat')])
      .filter(([, step]) => step !== '0'),
  )

const weeksControl = () => screen.queryByRole('radiogroup', { name: 'Weeks' })
const chart = () => screen.queryByRole('img', { name: /^Working sets a week/ })

// Thursday. With Monday weeks the current one starts on 21 December.
const NOW = in2026(12, 24, 20)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  await resetDb()
  await resetAndHydrateCustomExercises()
  window.history.pushState({}, '', '/levels')
})

afterEach(() => {
  vi.useRealTimers()
})

describe('Levels', () => {
  it('shows its sections in order, and the weeks control changes the map, chart, average and ranking', async () => {
    await seedFinishedWorkout(in2026(10, 13), { 'barbell-squat': 20 })
    await seedFinishedWorkout(in2026(11, 3), { 'cable-lateral-raise': 40 })
    await seedFinishedWorkout(in2026(11, 24), { 'barbell-bench-press': 10 })
    await seedFinishedWorkout(in2026(12, 1), { 'barbell-bench-press': 11, 'barbell-curl': 10 })
    await seedFinishedWorkout(in2026(12, 15), { 'barbell-bench-press': 12, 'barbell-curl': 8 })
    await seedFinishedWorkout(in2026(12, 22), { 'barbell-bench-press': 2, 'barbell-shrug': 3 })
    render(<App />)

    const control = await screen.findByRole('radiogroup', { name: 'Weeks' })
    const sections = [
      control,
      screen.getByRole('group', { name: 'Body map' }),
      screen.getByRole('heading', { name: /^Volume/ }),
      screen.getByRole('heading', { name: 'By muscle' }),
      screen.getByRole('heading', { name: /^Exercises/ }),
    ]
    sections.slice(1).forEach((section, i) => {
      expect(
        sections[i].compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })

    // 4 weeks: chest 33 / 4, biceps 18 / 4, everything 51 / 4.
    expect(within(control).getByRole('radio', { name: '4 weeks' })).toBeChecked()
    expect(document.body).toHaveTextContent('Average sets a week, last 4 full weeks.')
    expect(document.body).toHaveTextContent('12.8 sets a week on average · 5 so far this week')
    expect(chart()).toHaveAccessibleName(
      'Working sets a week. 23 Nov: 10, 30 Nov: 21, 7 Dec: 0, 14 Dec: 20, this week so far: 5. Average 12.8.',
    )
    expect(muscleRows()).toEqual(['Chest8.3', 'Biceps4.5'])
    expect(shaded()).toEqual({ chest: '2', biceps: '1' })
    expect(screen.getByRole('link', { name: 'Chest, 8.3 sets a week' })).toBeInTheDocument()
    expect(document.body).toHaveTextContent('This week only: Traps 3')
    expect(document.body).toHaveTextContent(
      'No sets: Lats, upper back, lower back, front delts, side delts, rear delts, triceps, forearms, abs, obliques, quads, hamstrings, glutes, adductors, abductors, calves',
    )

    // 8 weeks: side delts 40 / 8, chest 33 / 8, biceps 18 / 8, everything 91 / 8.
    const user = userEvent.setup()
    await user.click(within(control).getByRole('radio', { name: '8 weeks' }))
    expect(document.body).toHaveTextContent('Average sets a week, last 8 full weeks.')
    expect(document.body).toHaveTextContent('11.4 sets a week on average · 5 so far this week')
    expect(chart()).toHaveAccessibleName(
      'Working sets a week. 26 Oct: 0, 2 Nov: 40, 9 Nov: 0, 16 Nov: 0, 23 Nov: 10, 30 Nov: 21, 7 Dec: 0, 14 Dec: 20, this week so far: 5. Average 11.4.',
    )
    expect(muscleRows()).toEqual(['Side delts5', 'Chest4.1', 'Biceps2.3'])
    expect(shaded()).toEqual({ 'side delts': '2', chest: '1', biceps: '1' })

    // 12 weeks, only 10 of them available: everything 111 / 10.
    await user.click(within(control).getByRole('radio', { name: '12 weeks' }))
    expect(document.body).toHaveTextContent('Average sets a week, last 10 full weeks.')
    expect(document.body).toHaveTextContent('11.1 sets a week on average · 5 so far this week')
    expect(muscleRows()).toEqual(['Side delts4', 'Chest3.3', 'Quads2', 'Biceps1.8'])
  })

  it('shows only the empty state while no set counts', async () => {
    await seedFinishedWorkout(in2026(12, 15), { 'barbell-bench-press': 1 })
    await sets.setCompleted(`barbell-bench-press-${in2026(12, 15)}-0`, false)
    render(<App />)

    expect(await screen.findByText('No sets logged yet')).toBeInTheDocument()
    expect(document.body).toHaveTextContent(
      'Finish a workout and the muscles you trained fill in here.',
    )
    expect(document.querySelectorAll('[data-muscle="chest"]').length).toBeGreaterThan(0)
    expect(shaded()).toEqual({})
    expect(weeksControl()).toBeNull()
    expect(chart()).toBeNull()
    expect(screen.queryAllByRole('heading', { level: 2 })).toEqual([])
  })

  it('shows sets so far, without averages, control or chart, in the first week', async () => {
    await seedFinishedWorkout(in2026(12, 21), {
      'barbell-bench-press': 7,
      'cable-lateral-raise': 1,
    })
    await seedFinishedWorkout(in2026(12, 23), { 'barbell-curl': 5 })
    render(<App />)

    expect(
      await screen.findByText('Averages start after your first full week.'),
    ).toBeInTheDocument()
    expect(document.body).toHaveTextContent('13 sets so far this week')
    expect(document.body).toHaveTextContent('10+ sets this week')
    expect(document.body).toHaveTextContent('Sets so far this week. Tap a muscle for detail.')
    expect(muscleRows()).toEqual(['Chest7', 'Biceps5', 'Side delts1'])
    expect(shaded()).toEqual({ chest: '2', biceps: '2', 'side delts': '1' })
    expect(screen.getByRole('link', { name: 'Side delts, 1 set this week' })).toBeInTheDocument()
    expect(document.body).toHaveTextContent('No sets: Lats, upper back')
    expect(screen.getByRole('heading', { name: /^Exercises/ })).toBeInTheDocument()
    expect(weeksControl()).toBeNull()
    expect(chart()).toBeNull()
    expect(document.body).not.toHaveTextContent('on average')
  })

  it('keeps the weekly view with an average of 0 when only this week has sets in the window', async () => {
    await seedFinishedWorkout(in2026(10, 13), { 'barbell-squat': 20 })
    await seedFinishedWorkout(in2026(12, 22), { 'barbell-shrug': 1 })
    render(<App />)

    expect(await screen.findByRole('radiogroup', { name: 'Weeks' })).toBeInTheDocument()
    expect(document.body).toHaveTextContent('0 sets a week on average · 1 so far this week')
    expect(chart()).toHaveAccessibleName(
      'Working sets a week. 23 Nov: 0, 30 Nov: 0, 7 Dec: 0, 14 Dec: 0, this week so far: 1.',
    )
    expect(screen.getByRole('heading', { name: 'By muscle' })).toBeInTheDocument()
    expect(muscleRows()).toEqual([])
    expect(document.body).toHaveTextContent('This week only: Traps 1')
    const untrained = ALL_MUSCLES.filter((muscle) => muscle !== 'traps').join(', ')
    expect(document.body).toHaveTextContent(`No sets: ${untrained.replace(/^c/, 'C')}`)
  })

  it('shows the new totals on Levels and the muscle page after a past workout is edited', async () => {
    await seedFinishedWorkout(in2026(12, 15), { 'barbell-bench-press': 6 })
    render(<App />)
    const user = userEvent.setup()
    const openChest = async (average: number) => {
      await user.click(await screen.findByRole('link', { name: `Chest, ${average} sets a week` }))
      expect(await screen.findByRole('heading', { level: 1, name: 'Chest' })).toBeInTheDocument()
      expect(document.body).toHaveTextContent(`${average} sets a week on average`)
    }
    await openChest(6)
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(await screen.findByRole('link', { name: 'Workout' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Workout' })).toBeInTheDocument()

    await sets.setCompleted(`barbell-bench-press-${in2026(12, 15)}-0`, false)
    await user.click(screen.getByRole('link', { name: 'Levels' }))

    await openChest(5)
  })
})
