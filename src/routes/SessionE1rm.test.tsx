import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { db } from '@/db/ledger'
import { programs, settings, workouts } from '@/db/repos'
import { resetDb } from '@/db/test-utils'
import type { Unit } from '@/db/types'
import { SettingsProvider } from '@/settings/SettingsProvider'
import { __resetRestTimerForTests } from '@/stores/restTimerStore'
import { useSessionStore } from '@/stores/sessionStore'
import { topSetProgression } from '@/workouts/records'
import { SessionPage } from '@/routes/SessionPage'
import { ref, seedProgram } from '@/routes/editorTestUtils'

const BENCH = 'barbell-bench-press'
const DAY = 86_400_000

const store = () => useSessionStore.getState()
const setAt = (exercise: number, set: number) => store().exercises[exercise].sets[set]

function renderSession() {
  const router = createMemoryRouter(
    [
      { path: '/workout', element: <p>Workout tab</p> },
      { path: '/session', element: <SessionPage /> },
    ],
    { initialEntries: ['/session'] },
  )
  render(
    <SettingsProvider>
      <RouterProvider router={router} />
    </SettingsProvider>,
  )
}

async function start(ids: string[]) {
  const programId = await seedProgram('PPL', [{ name: 'Push', ids }])
  const tree = (await programs.loadTree(programId))!
  await store().start(programId, tree.days[0].day.id)
}

/** A finished workout, of bench by default, with one checked set of `weight` kg x 5 at RIR 1. */
async function seedBench(id: string, daysAgo: number, weight: number, exerciseId = BENCH) {
  const base = { createdAt: 1, updatedAt: 1, deletedAt: null }
  const startedAt = Date.now() - daysAgo * DAY
  await db.workouts.put({
    ...base,
    id,
    name: 'Push',
    startedAt,
    finishedAt: startedAt + 3_600_000,
    status: 'finished',
  })
  await db.workoutExercises.put({
    ...base,
    id: `${id}-e`,
    workoutId: id,
    orderIndex: 0,
    exerciseRef: ref(exerciseId),
  })
  await db.sets.put({
    ...base,
    id: `${id}-s`,
    workoutExerciseId: `${id}-e`,
    orderIndex: 0,
    type: 'working',
    weight,
    reps: 5,
    rir: 1,
    rirIsPlus: false,
    completedAt: startedAt + 600_000,
  })
}

function type(setId: string, field: 'weight' | 'reps', digits: string, unit: Unit = 'kg') {
  act(() => {
    store().openPad(setId, field, undefined, unit)
    for (const digit of digits) store().padKey(digit as '1')
    store().closePad()
  })
}

/** Enters `weight` x 5 at RIR 1 on a set, like the pad would. Does not check it. */
function enter(setId: string, weight: string, unit: Unit = 'kg') {
  type(setId, 'weight', weight, unit)
  type(setId, 'reps', '5', unit)
  act(() => store().setRir(setId, 1, false))
}

const toggle = (setId: string) => act(() => store().toggleComplete(setId, 'kg'))

/** The readout's text alternative, whatever it says. */
const spoken = () => screen.queryByText(/^e1RM \d/)?.textContent ?? null

/** The visible half beside the text alternative. */
function shown() {
  return screen.getByText(/^e1RM \d.*(kg|lb), /).parentElement!.querySelector<HTMLElement>(
    '[aria-hidden="true"]',
  )!
}
const shownText = () => shown().textContent!.replace(/\s/g, '')

describe('session: e1RM beside the exercise name', () => {
  beforeEach(async () => {
    await resetDb()
    store().reset()
    __resetRestTimerForTests()
  })

  afterEach(() => __resetRestTimerForTests())

  it("shows the latest session's e1RM until a working set is checked, then today's with its change", async () => {
    await seedBench('older', 9, 110)
    await seedBench('latest', 2, 100)
    await start([BENCH])
    const user = userEvent.setup()
    renderSession()

    expect(await screen.findByText('e1RM 120.0 kg, last session')).toBeInTheDocument()
    expect(shownText()).toBe('e1RM120.0lastsession')

    enter(setAt(0, 0).id, '105')
    expect(spoken()).toBe('e1RM 120.0 kg, last session')

    await user.click(screen.getByRole('checkbox', { name: 'Mark set 1 done' }))
    expect(spoken()).toBe('e1RM 126.0 kg, up 6.0 kg from last session')
  })

  it('follows edits to the checked set, and goes back to last session when it is unchecked', async () => {
    await seedBench('latest', 2, 100)
    await start([BENCH])
    renderSession()
    await screen.findByText('e1RM 120.0 kg, last session')
    const first = setAt(0, 0).id
    enter(first, '105')
    toggle(first)

    type(first, 'weight', '95')
    expect(spoken()).toBe('e1RM 114.0 kg, down 6.0 kg from last session')
    type(first, 'reps', '6')
    expect(spoken()).toBe('e1RM 117.2 kg, down 2.8 kg from last session')
    act(() => store().setRir(first, 2, false))
    expect(spoken()).toBe('e1RM 120.3 kg, up 0.3 kg from last session')

    toggle(first)
    expect(spoken()).toBe('e1RM 120.0 kg, last session')
  })

  it('ignores a checked warm-up', async () => {
    await seedBench('latest', 2, 100)
    await start([BENCH])
    renderSession()
    await screen.findByText('e1RM 120.0 kg, last session')
    enter(setAt(0, 0).id, '105')

    act(() => store().toggleWarmup(store().exercises[0].warmups[0].id, 'kg'))
    expect(store().exercises[0].warmups[0]).toMatchObject({ weight: 52.5, reps: 8, completedAt: expect.any(Number) })
    expect(spoken()).toBe('e1RM 120.0 kg, last session')
  })

  it('marks the change with a sign, an arrow and a colour, and no direction when it is equal', async () => {
    await seedBench('latest', 2, 100)
    await start([BENCH])
    renderSession()
    await screen.findByText('e1RM 120.0 kg, last session')
    const first = setAt(0, 0).id
    enter(first, '105')
    toggle(first)
    expect(shownText()).toBe('e1RM126.0+6.0vslast')
    expect(shown().querySelector('.lucide-arrow-up')?.closest('.text-trend-up')).toHaveTextContent('+6.0')

    type(first, 'weight', '95')
    expect(shownText()).toBe('e1RM114.0-6.0vslast')
    expect(shown().querySelector('.lucide-arrow-down')?.closest('.text-trend-down')).toHaveTextContent('-6.0')

    type(first, 'weight', '100')
    expect(spoken()).toBe('e1RM 120.0 kg, no change from last session')
    expect(shownText()).toBe('e1RM120.00.0vslast')
    expect(
      shown().querySelector('.lucide-arrow-up, .lucide-arrow-down, .text-trend-up, .text-trend-down'),
    ).toBeNull()
  })

  it('shows the value and the change in pounds when the unit is lb', async () => {
    await settings.getOrInit()
    await settings.update({ unit: 'lb' })
    await seedBench('latest', 2, 100)
    await start([BENCH])
    renderSession()
    expect(await screen.findByText('e1RM 264.6 lb, last session')).toBeInTheDocument()

    enter(setAt(0, 0).id, '230', 'lb')
    toggle(setAt(0, 0).id)
    // 230 x 1.2 = 276.0; 276 - 264.55 = 11.4.
    expect(spoken()).toBe('e1RM 276.0 lb, up 11.4 lb from last session')
    expect(shownText()).toBe('e1RM276.0+11.4vslast')
  })

  it('shows nothing without an earlier e1RM, then "first time" and no change', async () => {
    await start([BENCH])
    renderSession()
    await screen.findByRole('table', { name: 'Sets' })
    enter(setAt(0, 0).id, '105')
    expect(spoken()).toBeNull()

    toggle(setAt(0, 0).id)
    expect(await screen.findByText('e1RM 126.0 kg, first time')).toBeInTheDocument()
    expect(shownText()).toBe('e1RM126.0firsttime')
  })

  it('never says "first time" while the earlier sessions are still loading', async () => {
    await seedBench('latest', 2, 100)
    await start([BENCH])
    enter(setAt(0, 0).id, '105')
    toggle(setAt(0, 0).id)

    // Records what the page says at every change, from the first paint on.
    const seen: string[] = []
    const observer = new MutationObserver(() => seen.push(document.body.textContent ?? ''))
    observer.observe(document.body, { childList: true, characterData: true, subtree: true })
    renderSession()
    expect(await screen.findByText('e1RM 126.0 kg, up 6.0 kg from last session')).toBeInTheDocument()
    observer.disconnect()

    // The set table was on screen before the history arrived.
    expect(seen.some((text) => text.includes('Barbell Bench Press') && !text.includes('e1RM'))).toBe(true)
    expect(seen.filter((text) => text.includes('first time'))).toEqual([])
  })

  it("shows the new exercise's last session after a swap", async () => {
    await seedBench('bench', 2, 100)
    await seedBench('squat', 3, 150, 'barbell-squat')
    await start([BENCH])
    renderSession()
    await screen.findByText('e1RM 120.0 kg, last session')

    await act(() => store().swap(store().exercises[0].exercise.id, ref('barbell-squat'), 'keep'))
    expect(await screen.findByText('e1RM 180.0 kg, last session')).toBeInTheDocument()
  })

  it('shows the e1RM the finished session gets, also when the exercise is in the workout twice', async () => {
    await seedBench('latest', 2, 100)
    await start([BENCH, BENCH])
    renderSession()
    await screen.findByText('e1RM 120.0 kg, last session')

    // The second entry alone counts, until the first entry has a checked set.
    enter(setAt(1, 0).id, '90')
    toggle(setAt(1, 0).id)
    expect(await screen.findByText('e1RM 108.0 kg, down 12.0 kg from last session')).toBeInTheDocument()
    enter(setAt(0, 0).id, '105')
    toggle(setAt(0, 0).id)
    act(() => store().focusExercise(store().exercises[1].exercise.id))
    expect(await screen.findByText('e1RM 126.0 kg, up 6.0 kg from last session')).toBeInTheDocument()

    await act(() => store().finish())
    const sessions = topSetProgression(await workouts.historyForExercise(ref(BENCH)))
    expect(sessions.map((session) => session.e1rm)).toEqual([120, 126])
  })
})
