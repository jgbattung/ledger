import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '@/App'
import { ALL_MUSCLES } from '@/components/library/muscleGroups'
import { sets, settings, workouts } from '@/db/repos'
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
const viewControl = () => screen.queryByRole('radiogroup', { name: 'Volume view' })
const chart = () => screen.queryByRole('img', { name: /^Working sets a week/ })
const rollingChart = () => screen.queryByRole('img', { name: /^Working sets in the last/ })

/** The rolling stat line: "18 sets in the last 10 days". */
const rollingLine = () =>
  screen.getByText(
    (_, element) => element?.tagName === 'P' && /in the last \d+ days$/.test(element.textContent ?? ''),
  ).textContent

/** The "No sets" line for a page where only these muscles have sets. */
const noSetsExcept = (...trained: string[]) => {
  const names = ALL_MUSCLES.filter((muscle) => !trained.includes(muscle)).join(', ')
  return `No sets: ${names.charAt(0).toUpperCase()}${names.slice(1)}`
}

/** Local time, for the days outside 2026 and the times to the minute. */
const at = (year: number, month: number, day: number, hour = 18, minute = 0) =>
  new Date(year, month - 1, day, hour, minute).getTime()

const yearGrid = (year: number) =>
  screen.findByRole('img', { name: new RegExp(`^Workout days in ${year}: `) })
const days = (squares: string) =>
  [...document.querySelectorAll(squares)].map((square) => square.getAttribute('data-day'))
const trainedDays = () => days('[data-day][data-trained]')

/** The Consistency line: "1 workout this week · usually 0.5". */
const thisWeekLine = () =>
  screen.getByText(
    (_, element) => element?.tagName === 'P' && /^\d+ workouts? this week/.test(element.textContent ?? ''),
  )

/** The workouts listed under the year: where each opens, and its text. */
const workoutRows = () =>
  [...document.querySelectorAll('a[href^="/workouts/"]')].map((link) => [
    link.getAttribute('href'),
    link.textContent?.replace(/^Workout\s*/, 'Workout '),
  ])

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
      screen.getByRole('radiogroup', { name: 'Volume view' }),
      screen.getByRole('heading', { name: 'By muscle' }),
      screen.getByRole('heading', { name: 'Consistency' }),
      screen.getByRole('heading', { name: /^Exercises/ }),
    ]
    sections.slice(1).forEach((section, i) => {
      expect(
        sections[i].compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })

    expect(within(viewControl()!).getByRole('radio', { name: 'Weekly' })).toBeChecked()
    expect(rollingChart()).toBeNull()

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

  it('shows the sets of the last N days as a number, a line and a ranking, and only the weeks control changes the map', async () => {
    // Days ago: 90, 55, 28, 27, 14, 13, 10, 9, 7, 6 and 2.
    await seedFinishedWorkout(in2026(9, 25), { 'barbell-squat': 5 })
    await seedFinishedWorkout(in2026(10, 30), { 'barbell-curl': 40 })
    await seedFinishedWorkout(in2026(11, 26), { 'barbell-squat': 10 })
    await seedFinishedWorkout(in2026(11, 27), { 'cable-lateral-raise': 12 })
    await seedFinishedWorkout(in2026(12, 10), { 'barbell-curl': 8 })
    await seedFinishedWorkout(in2026(12, 11), { 'cable-lateral-raise': 2 })
    await seedFinishedWorkout(in2026(12, 14), { 'barbell-shrug': 9 })
    await seedFinishedWorkout(in2026(12, 15), { 'barbell-squat': 6 })
    await seedFinishedWorkout(in2026(12, 17), { 'barbell-curl': 5 })
    await seedFinishedWorkout(in2026(12, 18), { 'barbell-curl': 3 })
    await seedFinishedWorkout(in2026(12, 22), { 'barbell-bench-press': 4 })
    render(<App />)
    const user = userEvent.setup()

    await screen.findByRole('radiogroup', { name: 'Weeks' })
    // Chest is trained this week only, so the weekly averages leave it unshaded.
    const fourWeekMap = { 'side delts': '1', traps: '1', biceps: '1', quads: '1' }
    expect(shaded()).toEqual(fourWeekMap)
    await user.click(screen.getByRole('radio', { name: 'Rolling' }))

    expect(screen.getByRole('radio', { name: '7 days' })).toBeChecked()
    expect(chart()).toBeNull()
    expect(document.body).not.toHaveTextContent('on average')
    expect(document.body).not.toHaveTextContent('This week only')
    expect(document.body).toHaveTextContent(noSetsExcept('chest', 'biceps'))

    for (const { days, sets, line, rows } of [
      { days: 7, sets: 7, line: 'First 22, highest 25, latest 7.', rows: ['Chest4', 'Biceps3'] },
      {
        days: 14,
        sets: 29,
        line: 'First 22, highest 37, latest 29.',
        rows: ['Traps9', 'Biceps8', 'Quads6', 'Chest4', 'Side delts2'],
      },
      {
        days: 28,
        sets: 49,
        line: 'First 22, highest 59, latest 49.',
        rows: ['Biceps16', 'Side delts14', 'Traps9', 'Quads6', 'Chest4'],
      },
      {
        days: 10,
        sets: 18,
        line: 'First 22, highest 33, latest 18.',
        rows: ['Biceps8', 'Quads6', 'Chest4'],
      },
    ]) {
      await user.click(screen.getByRole('radio', { name: `${days} days` }))
      expect(rollingLine()).toBe(`${sets} sets in the last ${days} days`)
      expect(rollingChart()).toHaveAccessibleName(
        `Working sets in the last ${days} days, each day from 27 Nov to 24 Dec. ${line}`,
      )
      expect(muscleRows()).toEqual(rows)
      expect(shaded()).toEqual(fourWeekMap)
    }

    for (const { weeks, line, map } of [
      {
        weeks: 8,
        line: 'each day from 30 Oct to 24 Dec. First 40, highest 40, latest 18.',
        map: { ...fourWeekMap, biceps: '2' },
      },
      {
        weeks: 12,
        line: 'each day from 2 Oct to 24 Dec. First 5, highest 40, latest 18.',
        map: fourWeekMap,
      },
    ]) {
      await user.click(screen.getByRole('radio', { name: `${weeks} weeks` }))
      expect(rollingChart()).toHaveAccessibleName(`Working sets in the last 10 days, ${line}`)
      expect(screen.getByRole('radio', { name: '10 days' })).toBeChecked()
      expect(rollingLine()).toBe('18 sets in the last 10 days')
      expect(muscleRows()).toEqual(['Biceps8', 'Quads6', 'Chest4'])
      expect(shaded()).toEqual(map)
    }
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
    expect(viewControl()).toBeNull()
    expect(chart()).toBeNull()
    expect(document.body).not.toHaveTextContent('on average')
    expect(thisWeekLine()).toHaveTextContent(/^2 workouts this week$/)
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
      // The title shows before the sessions are read.
      expect(await screen.findByText(new RegExp(`^${average} sets a week on average`))).toBeInTheDocument()
    }
    // Nine days ago: outside the last 7 days, inside the last 10.
    const expectRolling = async (total: number) => {
      await user.click(await screen.findByRole('radio', { name: 'Rolling' }))
      expect(rollingLine()).toBe('0 sets in the last 7 days')
      expect(muscleRows()).toEqual([])
      expect(document.body).toHaveTextContent(noSetsExcept())
      await user.click(screen.getByRole('radio', { name: '10 days' }))
      expect(rollingLine()).toBe(`${total} sets in the last 10 days`)
      expect(rollingChart()).toHaveAccessibleName(new RegExp(`latest ${total}\\.$`))
      expect(muscleRows()).toEqual([`Chest${total}`])
    }
    await expectRolling(6)
    await openChest(6)
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(await screen.findByRole('link', { name: 'Workout' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Workout' })).toBeInTheDocument()

    await sets.setCompleted(`barbell-bench-press-${in2026(12, 15)}-0`, false)
    await user.click(screen.getByRole('link', { name: 'Levels' }))

    await expectRolling(5)
    await openChest(5)
  })

  it('fills exactly the local days of finished workouts, from 1 January to 31 December of a leap year', async () => {
    vi.setSystemTime(at(2024, 12, 31, 23, 50))
    for (const startedAt of [
      at(2023, 12, 31),
      at(2024, 1, 1, 0, 30),
      at(2024, 2, 29, 8),
      at(2024, 2, 29, 18),
      // Finished after midnight: it belongs to the day it started.
      at(2024, 6, 15, 23, 30),
      at(2024, 12, 31, 22),
    ]) {
      await seedFinishedWorkout(startedAt, { 'barbell-bench-press': 1 })
    }
    render(<App />)

    expect(await yearGrid(2024)).toHaveAccessibleName(
      'Workout days in 2024: 4. Jan 1, Feb 1, Mar 0, Apr 0, May 0, Jun 1, Jul 0, Aug 0, Sep 0, Oct 0, Nov 0, Dec 1.',
    )
    expect(trainedDays().sort()).toEqual(['2024-01-01', '2024-02-29', '2024-06-15', '2024-12-31'])
    const drawn = days('[data-day]').sort()
    expect(new Set(drawn).size).toBe(366)
    expect(drawn).toHaveLength(366)
    expect([drawn[0], drawn[365]]).toEqual(['2024-01-01', '2024-12-31'])
  })

  it.each([
    {
      weekStartsOn: 'mon' as const,
      // 1 January 2026 is a Thursday, 4 January a Sunday.
      squares: { '2026-01-01': [0, 3], '2026-01-04': [0, 6], '2026-12-31': [52, 3] },
      line: '1 workout this week · usually 1',
    },
    {
      weekStartsOn: 'sun' as const,
      squares: { '2026-01-01': [0, 4], '2026-01-04': [1, 0], '2026-12-31': [52, 4] },
      line: '2 workouts this week · usually 0.5',
    },
  ])(
    'places the days, and counts this week, by weeks starting on $weekStartsOn',
    async ({ weekStartsOn, squares, line }) => {
      await settings.getOrInit()
      await settings.update({ weekStartsOn })
      // 20 December is a Sunday: last week for Monday weeks, this week for Sunday weeks.
      for (const day of [8, 20, 22]) {
        await seedFinishedWorkout(in2026(12, day), { 'barbell-bench-press': 1 })
      }
      render(<App />)

      const grid = await yearGrid(2026)
      const columnAndRow = (day: string) => {
        const square = grid.querySelector(`[data-day="${day}"]`)
        return [Number(square?.getAttribute('x')), Number(square?.getAttribute('y'))]
      }
      expect(
        Object.fromEntries(Object.keys(squares).map((day) => [day, columnAndRow(day)])),
      ).toEqual(squares)
      expect(thisWeekLine().textContent).toBe(line)
    },
  )

  it('opens on the current year without a workout, and the arrows stop at the first and the current year', async () => {
    vi.setSystemTime(at(2027, 1, 2, 9))
    const first = at(2025, 11, 10)
    const latest = in2026(12, 22)
    await seedFinishedWorkout(first, { 'barbell-bench-press': 1 })
    await seedFinishedWorkout(in2026(3, 5), { 'barbell-bench-press': 3 })
    await seedFinishedWorkout(latest, { 'barbell-bench-press': 2 })
    render(<App />)
    const user = userEvent.setup()

    expect(await yearGrid(2027)).toBeInTheDocument()
    const previous = screen.getByRole('button', { name: 'Previous year' })
    const next = screen.getByRole('button', { name: 'Next year' })
    expect(screen.getByText('2027')).toBeInTheDocument()
    expect(days('[data-day]')).toHaveLength(365)
    expect(trainedDays()).toEqual([])
    expect(workoutRows()).toEqual([])
    expect(next).toBeDisabled()

    await user.click(previous)
    expect(await yearGrid(2026)).toBeInTheDocument()
    expect(screen.getByText('2026')).toBeInTheDocument()
    expect(workoutRows()).toEqual([[`/workouts/w${latest}`, 'Workout Tue 22 Dec · 2 sets']])
    expect(previous).toBeEnabled()
    expect(next).toBeEnabled()

    await user.click(previous)
    expect(await yearGrid(2025)).toBeInTheDocument()
    expect(trainedDays()).toEqual(['2025-11-10'])
    expect(workoutRows()).toEqual([[`/workouts/w${first}`, 'Workout Mon 10 Nov · 1 set']])
    expect(previous).toBeDisabled()

    await user.click(next)
    await user.click(next)
    expect(await yearGrid(2027)).toBeInTheDocument()
    expect(next).toBeDisabled()
  })

  it("lists every workout of the year's latest day, newest first, before a tap", async () => {
    const morning = in2026(12, 22, 8)
    const evening = in2026(12, 22, 18)
    await seedFinishedWorkout(in2026(12, 15), { 'barbell-bench-press': 5 })
    await seedFinishedWorkout(morning, { 'barbell-bench-press': 3 })
    await seedFinishedWorkout(evening, { 'barbell-curl': 4 })
    render(<App />)

    await yearGrid(2026)
    expect(workoutRows()).toEqual([
      [`/workouts/w${evening}`, 'Workout Tue 22 Dec · 4 sets'],
      [`/workouts/w${morning}`, 'Workout Tue 22 Dec · 3 sets'],
    ])
  })

  it('shows a workout removed and one added after a visit the next time Levels opens', async () => {
    await seedFinishedWorkout(in2026(12, 15), { 'barbell-bench-press': 1 })
    await seedFinishedWorkout(in2026(12, 22), { 'barbell-bench-press': 1 })
    render(<App />)
    const user = userEvent.setup()
    await yearGrid(2026)
    expect(trainedDays().sort()).toEqual(['2026-12-15', '2026-12-22'])

    await user.click(screen.getByRole('link', { name: 'Workout' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Workout' })).toBeInTheDocument()
    await workouts.softDelete(`w${in2026(12, 15)}`)
    await seedFinishedWorkout(in2026(12, 17), { 'barbell-bench-press': 1 })
    await user.click(screen.getByRole('link', { name: 'Levels' }))

    await yearGrid(2026)
    expect(trainedDays().sort()).toEqual(['2026-12-17', '2026-12-22'])
  })
})
