import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '@/App'
import { sets, settings, workouts } from '@/db/repos'
import { resetDb } from '@/db/test-utils'
import { seedProgram } from '@/routes/editorTestUtils'
import { useSessionStore } from '@/stores/sessionStore'
import { resetAndHydrateCustomExercises } from '@/test/customExercises'
import { in2026, seedFinishedWorkout } from '@/test/finishedWorkouts'

/** The default Dashboard widgets, driven through the app's own routes. */

const BENCH = 'barbell-bench-press'

// Thursday. With Monday weeks the current one starts on 21 December, with Sunday weeks on the 20th.
const NOW = in2026(12, 24, 20)

const findWidgets = () => screen.findByRole('heading', { level: 2, name: 'Weekly volume' })
const chart = () => screen.queryByRole('img', { name: /^Working sets a week/ })
const yearGrid = () => screen.getByRole('img', { name: /^Workout days in 2026: / })
const trainedDays = () =>
  [...document.querySelectorAll('[data-day][data-trained]')].map((day) => day.getAttribute('data-day'))
const recordRows = () => [...document.querySelectorAll('a[href^="/workouts/"]')]

beforeEach(async () => {
  // Fakes only the clock reading, so timers and Dexie keep running.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  await resetDb()
  await resetAndHydrateCustomExercises()
  useSessionStore.getState().reset()
  window.history.pushState({}, '', '/')
})

afterEach(() => {
  vi.useRealTimers()
  window.history.pushState({}, '', '/')
})

describe('Default Dashboard widgets', () => {
  it.each([
    { card: "today's card", activate: true, action: { role: 'button', name: 'Start workout' } },
    { card: 'the no-active-program card', activate: false, action: { role: 'link', name: 'Go to Workout' } },
  ])('shows the three widgets in order below $card', async ({ activate, action }) => {
    // A new install stores no widgets, and the defaults still show.
    expect((await settings.getOrInit()).dashboardWidgets).toEqual([])
    await seedProgram('PPL', [{ name: 'Push', ids: [BENCH] }], { activate })
    await seedFinishedWorkout(in2026(12, 15), { [BENCH]: 3 })
    render(<App />)

    const cardAction = await screen.findByRole(action.role, { name: action.name })
    await findWidgets()
    const below = screen
      .getAllByRole('heading', { level: 2 })
      .filter(
        (heading) =>
          cardAction.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
      )
    expect(below.map((heading) => heading.textContent)).toEqual([
      'Consistency',
      'Weekly volume',
      'Recent records',
    ])
  })

  it.each([
    {
      weekStartsOn: 'mon' as const,
      soFar: '1 set so far this week',
      weeks:
        '26 Oct: 0, 2 Nov: 4, 9 Nov: 0, 16 Nov: 0, 23 Nov: 0, 30 Nov: 0, 7 Dec: 0, 14 Dec: 8, this week so far: 1',
      line: '1 workout this week · usually 0.4',
    },
    {
      weekStartsOn: 'sun' as const,
      soFar: '3 sets so far this week',
      weeks:
        '25 Oct: 0, 1 Nov: 4, 8 Nov: 0, 15 Nov: 0, 22 Nov: 0, 29 Nov: 0, 6 Dec: 0, 13 Dec: 6, this week so far: 3',
      line: '2 workouts this week · usually 0.3',
    },
  ])(
    'counts this week and draws the last 8 full weeks plus now, by weeks starting on $weekStartsOn',
    async ({ weekStartsOn, soFar, weeks, line }) => {
      await settings.getOrInit()
      await settings.update({ weekStartsOn })
      // 10 weeks ago, so outside the bars.
      await seedFinishedWorkout(in2026(10, 13), { 'barbell-squat': 20 })
      await seedFinishedWorkout(in2026(11, 3), { 'cable-lateral-raise': 4 })
      await seedFinishedWorkout(in2026(12, 15), { [BENCH]: 6 })
      // A Sunday: last week for Monday weeks, this week for Sunday weeks.
      await seedFinishedWorkout(in2026(12, 20), { [BENCH]: 2 })
      await seedFinishedWorkout(in2026(12, 22), { [BENCH]: 1 })
      render(<App />)

      await findWidgets()
      expect(document.body).toHaveTextContent(soFar)
      expect(chart()).toHaveAccessibleName(`Working sets a week. ${weeks}.`)
      expect(document.body).toHaveTextContent(line)
      expect(yearGrid()).toHaveAccessibleName(/^Workout days in 2026: 5\./)
    },
  )

  it('lists the last three records in the current unit, each opening its workout', async () => {
    await settings.getOrInit()
    await settings.update({ unit: 'lb' })
    await seedFinishedWorkout(in2026(12, 1), { [BENCH]: 1 }, { weight: 60, reps: 10 })
    await seedFinishedWorkout(in2026(12, 3), { [BENCH]: 1 }, { weight: 65, reps: 10 })
    await seedFinishedWorkout(in2026(12, 8), { [BENCH]: 1 }, { weight: 100, reps: 5 })
    await seedFinishedWorkout(in2026(12, 15), { [BENCH]: 1 }, { weight: 70, reps: 10 })
    await seedFinishedWorkout(in2026(12, 16), { 'barbell-squat': 1 }, { weight: 100, reps: 8 })
    await seedFinishedWorkout(in2026(12, 22), { 'barbell-squat': 1 }, { weight: 110, reps: 6 })
    render(<App />)

    await findWidgets()
    const rows = recordRows()
    expect(rows.map((row) => row.getAttribute('href'))).toEqual([
      `/workouts/w${in2026(12, 22)}`,
      `/workouts/w${in2026(12, 15)}`,
      `/workouts/w${in2026(12, 8)}`,
    ])
    expect(rows[0]).toHaveTextContent(/^Barbell Squat\s*Heaviest · 22 Dec\s*242\.5 lb × 6$/)
    expect(rows[1]).toHaveTextContent(/^Barbell Bench Press\s*Best for 10 reps · 15 Dec\s*154\.3 lb × 10$/)
    expect(rows[2]).toHaveTextContent(/^Barbell Bench Press\s*Heaviest · 8 Dec\s*220\.5 lb × 5$/)
  })

  it('shows sets so far, without a chart or a usual number, in the first week', async () => {
    await seedFinishedWorkout(in2026(12, 21), { [BENCH]: 7 })
    await seedFinishedWorkout(in2026(12, 23), { 'barbell-curl': 1 })
    render(<App />)

    await findWidgets()
    expect(document.body).toHaveTextContent('2 workouts this week')
    expect(document.body).not.toHaveTextContent('usually')
    expect(trainedDays().sort()).toEqual(['2026-12-21', '2026-12-23'])
    expect(document.body).toHaveTextContent(
      '8 sets so far this week. Weekly bars start after your first full week.',
    )
    expect(chart()).toBeNull()
    expect(document.body).toHaveTextContent('Beat a previous best and it shows up here.')
    expect(recordRows()).toEqual([])
  })

  it('says what each widget will show while there is no finished workout', async () => {
    render(<App />)

    await findWidgets()
    expect(document.body).toHaveTextContent('No workouts yet')
    expect(yearGrid()).toHaveAccessibleName(/^Workout days in 2026: 0\./)
    expect(document.body).toHaveTextContent('Your weekly sets show up after your first workout.')
    expect(document.body).not.toHaveTextContent('so far this week')
    expect(chart()).toBeNull()
    expect(document.body).toHaveTextContent('Beat a previous best and it shows up here.')
  })

  it('shows a workout discarded, one edited and one added after a visit the next time the Dashboard opens', async () => {
    const edited = in2026(12, 8)
    const discarded = in2026(12, 15)
    const added = in2026(12, 22)
    await seedFinishedWorkout(in2026(12, 1), { [BENCH]: 2 }, { weight: 60, reps: 10 })
    await seedFinishedWorkout(edited, { [BENCH]: 1 }, { weight: 80, reps: 10 })
    await seedFinishedWorkout(discarded, { [BENCH]: 4 }, { weight: 90, reps: 10 })
    render(<App />)
    const user = userEvent.setup()

    await findWidgets()
    expect(chart()).toHaveAccessibleName(
      'Working sets a week. 30 Nov: 2, 7 Dec: 1, 14 Dec: 4, this week so far: 0.',
    )
    expect(trainedDays().sort()).toEqual(['2026-12-01', '2026-12-08', '2026-12-15'])
    expect(recordRows().map((row) => row.getAttribute('href'))).toEqual([
      `/workouts/w${discarded}`,
      `/workouts/w${edited}`,
    ])

    await user.click(screen.getByRole('link', { name: 'Workout' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Workout' })).toBeInTheDocument()
    await workouts.discard(`w${discarded}`)
    await sets.patchMany([[`${BENCH}-${edited}-0`, { weight: 85 }]])
    await seedFinishedWorkout(added, { [BENCH]: 2 }, { weight: 95, reps: 10 })
    await user.click(screen.getByRole('link', { name: 'Dashboard' }))

    await findWidgets()
    expect(chart()).toHaveAccessibleName(
      'Working sets a week. 30 Nov: 2, 7 Dec: 1, 14 Dec: 0, this week so far: 2.',
    )
    expect(trainedDays().sort()).toEqual(['2026-12-01', '2026-12-08', '2026-12-22'])
    const rows = recordRows()
    expect(rows.map((row) => row.getAttribute('href'))).toEqual([
      `/workouts/w${added}`,
      `/workouts/w${edited}`,
    ])
    expect(rows[1]).toHaveTextContent('85 kg × 10')
  })
})
