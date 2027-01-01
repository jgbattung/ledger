import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider, type InitialEntry } from 'react-router-dom'
import { db } from '@/db/ledger'
import { programs } from '@/db/repos'
import { resetDb } from '@/db/test-utils'
import { exerciseName, programTreeToDraft, type DraftExercise } from '@/programs/model'
import { ProgramCompletePage } from '@/routes/ProgramCompletePage'
import { SessionPage } from '@/routes/SessionPage'
import { WorkoutSummaryPage } from '@/routes/WorkoutSummaryPage'
import { ref, seedProgram } from '@/routes/editorTestUtils'
import { SettingsProvider } from '@/settings/SettingsProvider'
import { __resetRestTimerForTests } from '@/stores/restTimerStore'
import { useSessionStore } from '@/stores/sessionStore'

/** LG-085: the update sheet, from the real session page to the stored program day. */

const BENCH = 'barbell-bench-press'
const PULL_UP = 'pull-up'
const SQUAT = 'barbell-squat'
const DIP = 'triceps-dip'
const CURL = 'barbell-curl'
const nameOf = (exerciseId: string) => exerciseName(ref(exerciseId))

const ONE = 'Update Push with this change?'
const MANY = 'Update Push with these changes?'
const FAILED = "Couldn't update the program. Try again."

const store = () => useSessionStore.getState()

/** Planned rows are told apart by their timestamp, so time passes between steps. */
const later = () => vi.setSystemTime(Date.now() + 60_000)

/** Push in progress. Every seeded exercise has 3 sets of 8-12. */
async function startPush(ids: string[], days: { name: string; ids: string[] }[] = []) {
  const programId = await seedProgram('PPL', [{ name: 'Push', ids }, ...days])
  const dayId = (await programs.loadTree(programId))!.days[0].day.id
  await store().start(programId, dayId)
  later()
  return { programId, dayId }
}

const entryOf = (exerciseId: string) =>
  store().exercises.find((entry) => entry.exercise.exerciseRef.exerciseId === exerciseId)!

const swap = (from: string, to: string) => store().swap(entryOf(from).exercise.id, ref(to), 'keep')
const addSet = (exerciseId: string) => store().addSet(entryOf(exerciseId).exercise.id)
const remove = (exerciseId: string) => store().removeExercise(entryOf(exerciseId).exercise.id)
const add = (exerciseId: string, after: string) =>
  store().addExercises([ref(exerciseId)], {
    kind: 'after',
    workoutExerciseId: entryOf(after).exercise.id,
  })

/** Checks every set of the workout: 8 reps, or those of `reps` in set order. */
function logAll(reps: Record<string, number[]> = {}) {
  for (const { exercise, sets } of store().exercises) {
    for (const [i, set] of sets.entries()) {
      const count = reps[exercise.exerciseRef.exerciseId]?.[i] ?? 8
      store().openPad(set.id, 'reps', undefined, 'kg')
      for (const digit of String(count)) store().padKey(digit as '1')
      store().closePad()
      store().toggleComplete(set.id, 'kg')
    }
  }
}

function renderAt(entry: InitialEntry) {
  const router = createMemoryRouter(
    [
      { path: '/', element: <p>Dashboard</p> },
      { path: '/workout', element: <p>Workout tab</p> },
      { path: '/session', element: <SessionPage /> },
      { path: '/programs/:programId/complete', element: <ProgramCompletePage /> },
      { path: '/workouts/:workoutId', element: <WorkoutSummaryPage /> },
    ],
    { initialEntries: [entry] },
  )
  render(
    <SettingsProvider>
      <RouterProvider router={router} />
    </SettingsProvider>,
  )
  return router
}

const allRows = async () =>
  (await db.programExercises.toArray()).sort((a, b) => a.id.localeCompare(b.id))

/** The stored day as `[exercise, sets, lowest reps, highest reps]`. */
const storedDay = async (programId: string) =>
  (await programs.loadTree(programId))!.days[0].exercises.map((row) => [
    row.exerciseRef.exerciseId,
    row.workingSets,
    row.repMin,
    row.repMax,
  ])

/** Saves other targets for the first exercise of Push, as the editor in another tab does. */
async function editFirstRow(programId: string, targets: Partial<DraftExercise>) {
  const draft = programTreeToDraft((await programs.loadTree(programId))!)
  Object.assign(draft.days[0].exercises[0], targets)
  await programs.saveTree(draft)
}

/**
 * Waits for the summary and for the program reads it has started: IndexedDB
 * answers in order, so reads made here end after those of the page. A sheet
 * that is going to open is open afterwards.
 */
async function summaryShown(programId: string) {
  await screen.findByRole('heading', { level: 1, name: 'Push', hidden: true })
  await act(async () => {
    await programs.loadTree(programId)
    await programs.loadTree(programId)
  })
}

/** Taps Finish on the real session page. Every set must be checked. */
async function finishFromSession() {
  const user = userEvent.setup()
  const router = renderAt('/session')
  await user.click(await screen.findByRole('button', { name: 'Finish workout' }))
  return { user, router }
}

const rowWith = (detail: string) => screen.getByRole('checkbox', { description: detail })
const updateButton = () => screen.getByRole('button', { name: 'Update program' })
const rows = () =>
  within(screen.getByRole('dialog'))
    .getAllByRole('checkbox')
    .map((row) => [row.getAttribute('aria-label'), row.getAttribute('aria-checked')])

describe('updating the program from a finished workout', () => {
  beforeEach(async () => {
    await resetDb()
    store().reset()
    __resetRestTimerForTests()
    vi.useFakeTimers({ toFake: ['Date'] })
  })

  afterEach(() => {
    __resetRestTimerForTests()
    vi.useRealTimers()
  })

  it('offers every change ticked, and stores exactly the ticked ones with the targets shown', async () => {
    const { programId } = await startPush([BENCH, PULL_UP, SQUAT])
    await swap(BENCH, DIP)
    await addSet(DIP)
    await add(CURL, DIP)
    await addSet(CURL)
    await remove(PULL_UP)
    logAll({ [CURL]: [95, 105] })
    const { user } = await finishFromSession()

    expect(await screen.findByRole('dialog', { name: MANY })).toHaveAccessibleDescription(
      'Only this day changes. Past workouts stay as they are.',
    )
    expect(rows()).toEqual([
      [nameOf(DIP), 'true'],
      [nameOf(DIP), 'true'],
      [nameOf(CURL), 'true'],
      [nameOf(PULL_UP), 'true'],
    ])
    expect(rowWith('Added, 2 sets of 95-100')).toHaveAccessibleName(nameOf(CURL))

    await user.click(rowWith(`Replaces ${nameOf(BENCH)}`))
    await user.click(rowWith('Removed from this day'))
    expect(rowWith('4 sets instead of 3')).toHaveAccessibleName(nameOf(BENCH))
    await user.click(updateButton())

    expect(await screen.findByText('Push updated in your program')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await storedDay(programId)).toEqual([
      [BENCH, 4, 8, 12],
      [CURL, 2, 95, 100],
      [PULL_UP, 3, 8, 12],
      [SQUAT, 3, 8, 12],
    ])
  })

  it('opens no sheet for an unchanged workout, and one for the same day with a set added', async () => {
    const { programId, dayId } = await startPush([BENCH])
    logAll()
    await finishFromSession()
    await summaryShown(programId)
    expect(screen.queryByRole('dialog')).toBeNull()

    cleanup()
    later()
    await store().start(programId, dayId)
    later()
    await addSet(BENCH)
    logAll()
    await finishFromSession()
    await summaryShown(programId)
    expect(screen.getByRole('dialog', { name: ONE })).toBeInTheDocument()
  })

  it('opens the sheet on the summary after the completion page is closed', async () => {
    const { programId } = await startPush([BENCH])
    await programs.update(programId, { targetCycleCount: 1 })
    await swap(BENCH, DIP)
    logAll()
    const { user } = await finishFromSession()

    const close = await screen.findByRole('button', { name: 'Close' })
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.click(close)
    expect(await screen.findByRole('dialog', { name: ONE })).toBeInTheDocument()
    expect(rowWith(`Replaces ${nameOf(BENCH)}, same 3 sets of 8-12`)).toHaveAccessibleName(nameOf(DIP))
  })

  it.each([
    { answer: 'Not now', saves: false },
    { answer: 'Escape', saves: false },
    { answer: 'Update program', saves: true },
  ])('after $answer the sheet does not return on a reload (program saved: $saves)', async ({ answer, saves }) => {
    const { programId } = await startPush([BENCH, SQUAT])
    await swap(BENCH, DIP)
    logAll()
    const before = await allRows()
    const { user, router } = await finishFromSession()
    await screen.findByRole('dialog', { name: ONE })

    if (answer === 'Escape') await user.keyboard('{Escape}')
    else await user.click(screen.getByRole('button', { name: answer }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    if (saves) expect((await storedDay(programId))[0]).toEqual([DIP, 3, 8, 12])
    else expect(await allRows()).toEqual(before)

    // A reload mounts the page again from the same history entry.
    const entry = router.state.location
    cleanup()
    renderAt(entry)
    await summaryShown(programId)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('disables Update program while nothing is ticked', async () => {
    await startPush([BENCH, SQUAT])
    await swap(BENCH, DIP)
    logAll()
    const { user } = await finishFromSession()
    await screen.findByRole('dialog', { name: ONE })
    expect(updateButton()).toBeEnabled()
    await user.click(screen.getByRole('checkbox'))
    expect(updateButton()).toBeDisabled()
  })

  it('a failed write changes nothing, keeps the picks and can be tried again', async () => {
    const { programId } = await startPush([BENCH, PULL_UP, SQUAT])
    await swap(BENCH, DIP)
    await addSet(DIP)
    await remove(PULL_UP)
    logAll()
    const { user } = await finishFromSession()
    await screen.findByRole('dialog', { name: MANY })
    await user.click(rowWith('4 sets instead of 3'))
    const before = await allRows()

    // The first row is written and the second one fails, so a partial write would show.
    let writes = 0
    const failSecond = () => {
      writes += 1
      if (writes === 2) throw new Error('QuotaExceededError')
    }
    db.programExercises.hook('updating', failSecond)
    try {
      await user.click(updateButton())
      expect(await screen.findByRole('alert')).toHaveTextContent(FAILED)
    } finally {
      db.programExercises.hook('updating').unsubscribe(failSecond)
    }
    expect(await allRows()).toEqual(before)
    expect(rows().map(([, checked]) => checked)).toEqual(['true', 'false', 'true'])

    await user.click(updateButton())
    expect(await screen.findByText('Push updated in your program')).toBeInTheDocument()
    expect(await storedDay(programId)).toEqual([
      [DIP, 3, 8, 12],
      [SQUAT, 3, 8, 12],
    ])
  })

  it.each([
    { edited: 'sets', targets: { workingSets: 5 }, shown: '5 sets of 8-12', stored: [5, 8, 12] },
    { edited: 'lowest reps', targets: { repMin: 6 }, shown: '3 sets of 6-12', stored: [3, 6, 12] },
    { edited: 'highest reps', targets: { repMax: 15 }, shown: '3 sets of 8-15', stored: [3, 8, 15] },
  ])('refuses a swap whose $edited changed while the sheet was open, then saves the new targets it shows', async ({ targets, shown, stored }) => {
    const { programId } = await startPush([BENCH, SQUAT])
    await swap(BENCH, DIP)
    await addSet(SQUAT)
    logAll()
    const { user } = await finishFromSession()
    await screen.findByRole('dialog', { name: MANY })
    await user.click(rowWith('4 sets instead of 3'))
    expect(rowWith(`Replaces ${nameOf(BENCH)}, same 3 sets of 8-12`)).toBeChecked()
    later()
    await editFirstRow(programId, targets)
    const edited = await allRows()

    await user.click(updateButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILED)
    expect(await allRows()).toEqual(edited)
    expect(rowWith(`Replaces ${nameOf(BENCH)}, same ${shown}`)).toBeChecked()
    expect(rowWith('4 sets instead of 3')).not.toBeChecked()

    await user.click(updateButton())
    expect(await screen.findByText('Push updated in your program')).toBeInTheDocument()
    expect(await storedDay(programId)).toEqual([
      [DIP, ...stored],
      [SQUAT, 3, 8, 12],
    ])
  })

  it('saves a swap at once when only the rest time changed while the sheet was open', async () => {
    const { programId } = await startPush([BENCH])
    await swap(BENCH, DIP)
    logAll()
    const { user } = await finishFromSession()
    await screen.findByRole('dialog', { name: ONE })
    later()
    await editFirstRow(programId, { restSeconds: 240 })

    await user.click(updateButton())
    expect(await screen.findByText('Push updated in your program')).toBeInTheDocument()
    expect((await programs.loadTree(programId))!.days[0].exercises).toMatchObject([
      { exerciseRef: ref(DIP), restSeconds: 240, workingSets: 3, repMin: 8, repMax: 12 },
    ])
  })

  it.each([
    {
      problem: 'no exercise',
      change: async () => {
        await add(CURL, BENCH)
        await remove(BENCH)
      },
      untick: 'Added, 1 set of 8',
      message: 'Push needs at least one exercise. Change your picks.',
    },
    {
      problem: 'the same exercise twice',
      change: async () => {
        await swap(BENCH, DIP)
        await add(BENCH, DIP)
      },
      untick: `Replaces ${nameOf(BENCH)}, same 3 sets of 8-12`,
      message: `${nameOf(BENCH)} would be on this day twice. Change your picks.`,
    },
  ])('refuses picks that leave the day with $problem, and says why', async ({ change, untick, message }) => {
    const { programId } = await startPush([BENCH])
    await change()
    logAll()
    const { user } = await finishFromSession()
    await screen.findByRole('dialog', { name: MANY })
    expect(screen.queryByRole('alert')).toBeNull()

    await user.click(rowWith(untick))
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    const before = await allRows()
    await user.click(updateButton())
    await summaryShown(programId)
    expect(await allRows()).toEqual(before)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(message)
  })
})
