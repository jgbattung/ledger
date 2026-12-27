import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import App from '@/App'
import { resetDb } from '@/db/test-utils'
import { resetAndHydrateCustomExercises } from '@/test/customExercises'
import { in2026, seedFinishedWorkout } from '@/test/finishedWorkouts'

/** Opens a muscle page by its address and waits for its data. */
async function openMuscle(path: string, title: string, subtitle: string) {
  window.history.pushState({}, '', `/levels/muscles/${path}`)
  render(<App />)
  expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
  expect(await screen.findByText(subtitle)).toBeInTheDocument()
}

/** The exercise rows as shown, with where they lead. */
const exerciseRows = () =>
  [...document.querySelectorAll('a[href^="/exercises/"]')].map((link) => [
    link.textContent,
    link.getAttribute('href'),
  ])

const weeksControl = () => screen.queryByRole('radiogroup', { name: 'Weeks' })
const charts = () => screen.queryAllByRole('img', { name: /sets a week/ })

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  // Thursday. With Monday weeks the current one starts on 21 December.
  vi.setSystemTime(in2026(12, 24, 20))
  await resetDb()
  await resetAndHydrateCustomExercises()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('Muscle page', () => {
  it("shows an average of 0, the chart and this week's exercises for a muscle trained only this week", async () => {
    await seedFinishedWorkout(in2026(11, 24), { 'barbell-bench-press': 10 })
    await seedFinishedWorkout(in2026(12, 22), { 'barbell-shrug': 3 })

    await openMuscle('traps', 'Traps', '0 sets a week on average · 3 so far this week')

    expect(weeksControl()).toBeInTheDocument()
    expect(charts()).toHaveLength(1)
    expect(charts()[0]).toHaveAccessibleName(
      'Traps sets a week. 23 Nov: 0, 30 Nov: 0, 7 Dec: 0, 14 Dec: 0, this week so far: 3.',
    )
    expect(screen.getByRole('heading', { name: /^Exercises\s*sets this week$/ })).toBeInTheDocument()
    expect(exerciseRows()).toEqual([
      ['Barbell Shrug3', '/exercises/db/barbell-shrug?tab=progress'],
    ])
  })

  it("shows sets so far and this week's exercises, without control or chart, in the first week", async () => {
    await seedFinishedWorkout(in2026(12, 22), {
      'incline-barbell-bench-press': 3,
      'barbell-bench-press': 4,
      'barbell-curl': 5,
    })

    await openMuscle(
      'chest',
      'Chest',
      '7 sets so far this week. Averages start after your first full week.',
    )

    expect(weeksControl()).toBeNull()
    expect(charts()).toEqual([])
    expect(screen.getByRole('heading', { name: /^Exercises\s*sets this week$/ })).toBeInTheDocument()
    expect(exerciseRows().map(([text]) => text)).toEqual([
      'Barbell Bench Press4',
      'Incline Barbell Bench Press3',
    ])
  })

  it('has its own message for a muscle with no sets', async () => {
    // The curl trains forearms only as a secondary muscle, which never counts.
    await seedFinishedWorkout(in2026(10, 13), { 'barbell-curl': 5 })
    await seedFinishedWorkout(in2026(12, 22), { 'barbell-curl': 5 })

    await openMuscle(
      'forearms?weeks=8',
      'Forearms',
      'Working sets where this is a primary muscle',
    )

    expect(screen.getByText('No sets in the last 8 weeks')).toBeInTheDocument()
    expect(
      screen.getByText('Exercises with forearms as a primary muscle count here.'),
    ).toBeInTheDocument()
    expect(weeksControl()).toBeInTheDocument()
    expect(charts()).toEqual([])
    expect(exerciseRows()).toEqual([])
  })
})
