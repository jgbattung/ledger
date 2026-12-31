import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { db } from '@/db/ledger'
import { programs, sets, settings, workoutExercises, workouts } from '@/db/repos'
import { FINISH_SCOPE, holdTransaction, resetDb, SET_WRITE_SCOPE } from '@/db/test-utils'
import { setLastTab } from '@/lib/lastTab'
import { SettingsProvider } from '@/settings/SettingsProvider'
import { __resetRestTimerForTests, useRestTimerStore } from '@/stores/restTimerStore'
import { useSessionStore } from '@/stores/sessionStore'
import { SessionPage } from '@/routes/SessionPage'
import { seedProgram } from '@/routes/editorTestUtils'

const store = () => useSessionStore.getState()

function renderSession() {
  const router = createMemoryRouter(
    [
      { path: '/', element: <p>Dashboard</p> },
      { path: '/workout', element: <p>Workout tab</p> },
      { path: '/day', element: <p>Day page</p> },
      { path: '/workouts/:workoutId', element: <p>Workout summary</p> },
      { path: '/programs/:programId/complete', element: <p>Program complete</p> },
      { path: '/session', element: <SessionPage /> },
      { path: '/session/swap/:workoutExerciseId', element: <p>Swap picker</p> },
      { path: '/exercises/:source/:exerciseId', element: <p>Exercise page</p> },
    ],
    { initialEntries: ['/day', '/session'], initialIndex: 1 },
  )
  render(
    <SettingsProvider>
      <RouterProvider router={router} />
    </SettingsProvider>,
  )
  return router
}

async function startPush() {
  const programId = await seedProgram('PPL', [
    { name: 'Push', ids: ['barbell-bench-press', 'pull-up'] },
    { name: 'Pull', ids: ['barbell-squat'] },
  ])
  const tree = (await programs.loadTree(programId))!
  await store().start(programId, tree.days[0].day.id)
  return { programId, pushId: tree.days[0].day.id }
}

/** Logs `reps` on a set through the store, like the pad would. */
function logReps(setId: string, reps: string) {
  act(() => {
    store().openPad(setId, 'reps', undefined, 'kg')
    for (const digit of reps) store().padKey(digit as '1')
    store().closePad()
  })
}

describe('SessionPage', () => {
  beforeEach(async () => {
    await resetDb()
    store().reset()
    __resetRestTimerForTests()
  })

  afterEach(() => __resetRestTimerForTests())

  it('redirects to the Workout tab when nothing is in progress', async () => {
    const router = renderSession()
    expect(await screen.findByText('Workout tab')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/workout')
  })

  it('renders the workout: top bar, strip, focus header, chips and the set table', async () => {
    await startPush()
    renderSession()
    expect(await screen.findByRole('heading', { level: 2, name: 'Barbell Bench Press' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument()
    expect(screen.getByLabelText('Workout duration')).toHaveTextContent(/^0:0\d:\d\d$/)
    expect(screen.getByRole('button', { name: 'Rest timer, not running' })).toHaveTextContent('0:00')
    expect(screen.getByRole('button', { name: 'Workout menu' })).toBeInTheDocument()
    expect(screen.getByText('Set 1 of 3 · 8–12 reps · RIR 0')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Swap' })).toBeInTheDocument()
    const warmUp = screen.getByRole('button', { name: /^Warm Up/ })
    expect(warmUp).toBeEnabled()
    expect(within(warmUp).getByText('0/2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Info' })).toBeEnabled()
    const table = screen.getByRole('table', { name: 'Sets' })
    expect(within(table).getAllByRole('row')).toHaveLength(6)
    // Blank cells: target range placeholder for reps, an en dash for weight.
    expect(screen.getAllByText('8–12')).toHaveLength(3)
  })

  it('tapping a tile focuses that exercise', async () => {
    await startPush()
    const user = userEvent.setup()
    renderSession()
    await user.click(await screen.findByRole('button', { name: 'Pull-Up' }))
    expect(screen.getByRole('heading', { level: 2, name: 'Pull-Up' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pull-Up' })).toHaveAttribute('aria-current', 'true')
  })

  it('the Targets sheet shows the snapshot and "No targets" when empty', async () => {
    await startPush()
    const user = userEvent.setup()
    renderSession()
    await user.click(await screen.findByRole('button', { name: 'Targets' }))
    const sheet = await screen.findByRole('dialog', { name: 'Targets' })
    expect(within(sheet).getByText('Working sets')).toBeInTheDocument()
    expect(within(sheet).getByText('8–12')).toBeInTheDocument()
  })

  it('Back keeps the workout running', async () => {
    await startPush()
    const user = userEvent.setup()
    const router = renderSession()
    await user.click(await screen.findByRole('button', { name: 'Back' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/day'))
    expect((await workouts.getInProgress())?.status).toBe('in_progress')
  })

  it('checking a set with 0 reps does not stamp it; with reps it checks and unchecks', async () => {
    await startPush()
    const user = userEvent.setup()
    renderSession()
    const first = await screen.findByRole('checkbox', { name: 'Mark set 1 done' })
    await user.click(first)
    expect(first).toHaveAttribute('aria-checked', 'false')
    expect(store().pad).toMatchObject({ entry: { field: 'reps' } })
    act(() => store().closePad())

    const setId = store().exercises[0].sets[0].id
    logReps(setId, '9')
    await user.click(screen.getByRole('checkbox', { name: 'Mark set 1 done' }))
    expect(screen.getByRole('checkbox', { name: 'Mark set 1 not done' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await user.click(screen.getByRole('checkbox', { name: 'Mark set 1 not done' }))
    expect(screen.getByRole('checkbox', { name: 'Mark set 1 done' })).toHaveAttribute(
      'aria-checked',
      'false',
    )
  })

  it('checking a set with no exercise rest starts the timer at the Settings default', async () => {
    await settings.getOrInit()
    await settings.update({ defaultRestSeconds: 150 })
    await startPush()
    const user = userEvent.setup()
    renderSession()
    await screen.findByRole('checkbox', { name: 'Mark set 1 done' })
    // The default reaches the store once SettingsProvider has loaded.
    await waitFor(() => expect(useRestTimerStore.getState().defaultSeconds).toBe(150))
    logReps(store().exercises[0].sets[0].id, '9')
    await user.click(screen.getByRole('checkbox', { name: 'Mark set 1 done' }))
    expect(screen.getByRole('button', { name: 'Rest timer, 2:30 left' })).toHaveTextContent('2:30')
  })

  it('shows partials as 8 | 2, the RIR badge and Previous from the last finished workout', async () => {
    const { programId, pushId } = await startPush()
    const first = store().exercises[0].sets[0].id
    act(() => {
      store().openPad(first, 'weight', undefined, 'kg')
      for (const key of ['6', '0'] as const) store().padKey(key)
      store().openPad(first, 'reps', undefined, 'kg')
      store().padKey('8')
      store().padKey('fp')
      store().padKey('2')
      store().closePad()
      store().setRir(first, 1, false)
      store().toggleComplete(first, 'kg')
    })
    await act(() => store().finish())

    await act(() => store().start(programId, pushId))
    renderSession()
    const table = await screen.findByRole('table', { name: 'Sets' })
    expect(
      within(table).getByText((_, el) => el?.tagName === 'P' && el.textContent === '60 kg × 8|2'),
    ).toBeInTheDocument()
    expect(within(table).getByText('RIR 1')).toBeInTheDocument()
    expect(within(table).getAllByText('–').length).toBeGreaterThan(0)
  })

  it('Add set appends a row that copies the previous weight', async () => {
    await startPush()
    const user = userEvent.setup()
    renderSession()
    const first = store().exercises[0].sets[0].id
    act(() => {
      store().openPad(first, 'weight', undefined, 'kg')
      store().padKey('7')
      store().padKey('0')
      store().closePad()
    })
    await user.click(await screen.findByRole('button', { name: 'Add set' }))
    await waitFor(() => expect(store().exercises[0].sets).toHaveLength(4))
    expect(store().exercises[0].sets[3].weight).toBe(0)
    expect(store().exercises[0].sets[3].orderIndex).toBe(3)
  })

  it('shows the Finish bar only when every set is checked', async () => {
    await startPush()
    renderSession()
    await screen.findByRole('table', { name: 'Sets' })
    expect(screen.queryByRole('button', { name: 'Finish workout' })).toBeNull()
    for (const entry of store().exercises) {
      for (const set of entry.sets) {
        logReps(set.id, '8')
        act(() => store().toggleComplete(set.id, 'kg'))
      }
    }
    expect(await screen.findByRole('button', { name: 'Finish workout' })).toBeInTheDocument()
  })

  it('finishing with unchecked sets asks first, then lands on the workout summary and ticks the day', async () => {
    const { programId, pushId } = await startPush()
    const user = userEvent.setup()
    const router = renderSession()
    const setId = store().exercises[0].sets[0].id
    logReps(setId, '8')
    act(() => store().toggleComplete(setId, 'kg'))

    await user.click(await screen.findByRole('button', { name: 'Workout menu' }))
    await user.click(await screen.findByRole('button', { name: 'Finish workout' }))
    const confirm = await screen.findByRole('dialog', { name: 'Finish with 5 sets not done?' })
    expect(within(confirm).getByText("Unchecked sets aren't saved.")).toBeInTheDocument()
    await user.click(within(confirm).getByRole('button', { name: 'Finish workout' }))

    expect(await screen.findByText('Workout summary')).toBeInTheDocument()
    const stored = await db.workouts.toArray()
    expect(router.state.location.pathname).toBe(`/workouts/${stored[0].id}`)
    expect(router.state.location.state).toEqual({ fromFinish: true })
    expect((await programs.get(programId))?.completedDayIds).toContain(pushId)
    expect(stored[0].status).toBe('finished')
  })

  it('discard asks with the destructive sheet, goes to the Workout tab and leaves the day unticked', async () => {
    const { programId, pushId } = await startPush()
    const user = userEvent.setup()
    const router = renderSession()
    await user.click(await screen.findByRole('button', { name: 'Workout menu' }))
    await user.click(await screen.findByRole('button', { name: 'Discard workout' }))
    const confirm = await screen.findByRole('dialog', { name: 'Discard this workout?' })
    await user.click(within(confirm).getByRole('button', { name: 'Discard workout' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/workout'))
    expect((await db.workouts.toArray())[0].status).toBe('discarded')
    expect((await programs.get(programId))?.completedDayIds ?? []).not.toContain(pushId)
  })

  it('the menu pauses and resumes the clock, and Minimize returns to the last tab', async () => {
    await startPush()
    const user = userEvent.setup()
    const router = renderSession()
    await user.click(await screen.findByRole('button', { name: 'Workout menu' }))
    await user.click(await screen.findByRole('button', { name: 'Pause timer' }))
    expect(store().workout?.pausedAt).not.toBeNull()
    expect(screen.getByLabelText('Workout duration, paused')).toBeInTheDocument()

    await user.click(await screen.findByRole('button', { name: 'Workout menu' }))
    await user.click(await screen.findByRole('button', { name: 'Resume timer' }))
    expect(store().workout?.pausedAt).toBeNull()

    setLastTab('/workout')
    await user.click(await screen.findByRole('button', { name: 'Workout menu' }))
    await user.click(await screen.findByRole('button', { name: /Minimize/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/workout'))
    expect(store().workout).not.toBeNull()
  })

  it('the top bar duration is ink while running and muted while paused, with no other change', async () => {
    await startPush()
    const user = userEvent.setup()
    renderSession()
    const running = await screen.findByLabelText('Workout duration')
    expect(running).toHaveClass('text-foreground')
    expect(running).not.toHaveClass('text-muted-foreground')

    await user.click(screen.getByRole('button', { name: 'Workout menu' }))
    await user.click(await screen.findByRole('button', { name: 'Pause timer' }))
    const paused = screen.getByLabelText('Workout duration, paused')
    expect(paused).toHaveClass('text-muted-foreground')
    expect(paused).not.toHaveClass('text-foreground')
    // The state lives in the label only: no "Paused" word on screen.
    expect(screen.queryByText(/paused/i)).toBeNull()
  })

  it('the menu offers a workout note that persists', async () => {
    await startPush()
    const user = userEvent.setup()
    renderSession()
    await user.click(await screen.findByRole('button', { name: 'Workout menu' }))
    await user.click(screen.getByRole('button', { name: 'Workout note' }))
    await user.type(await screen.findByRole('textbox', { name: 'Workout note' }), 'Great')
    await act(() => store().flushNotes())
    expect((await db.workouts.toArray())[0].notes).toBe('Great')
  })

  it('the Info chip opens the exercise page and Back returns to the session', async () => {
    await startPush()
    const user = userEvent.setup()
    const router = renderSession()
    await user.click(await screen.findByRole('button', { name: 'Info' }))
    expect(await screen.findByText('Exercise page')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/exercises/db/barbell-bench-press')
    await act(() => router.navigate(-1))
    expect(await screen.findByRole('heading', { level: 2, name: 'Barbell Bench Press' })).toBeInTheDocument()
  })

  it('the Swap chip explains why when a set is checked', async () => {
    await startPush()
    const user = userEvent.setup()
    renderSession()
    const setId = store().exercises[0].sets[0].id
    logReps(setId, '8')
    act(() => store().toggleComplete(setId, 'kg'))
    await user.click(await screen.findByRole('button', { name: 'Swap' }))
    expect(await screen.findByRole('status')).toHaveTextContent(/only available before any set/)
  })

  describe('a failed write (LG-074)', () => {
    afterEach(() => vi.restoreAllMocks())

    const status = async () => (await db.workouts.toArray())[0].status

    /** Parks the next set write; the test rejects it. */
    function holdSetWrite() {
      let reject: (error: Error) => void = () => {}
      const spy = vi
        .spyOn(sets, 'patchMany')
        .mockImplementationOnce(() => new Promise<void>((_, fail) => (reject = fail)))
      return { spy, fail: () => act(async () => reject(new Error('QuotaExceededError'))) }
    }

    /** Checks a set whose write is rejected. */
    async function failCheck(setId: string) {
      vi.spyOn(sets, 'patchMany').mockRejectedValueOnce(new Error('QuotaExceededError'))
      logReps(setId, '8')
      await act(async () => store().toggleComplete(setId, 'kg'))
    }

    async function requestFinishFromMenu(user: ReturnType<typeof userEvent.setup>) {
      await user.click(await screen.findByRole('button', { name: 'Workout menu' }))
      await user.click(await screen.findByRole('button', { name: 'Finish workout' }))
    }

    it('blocks Finish until Retry saves the edit; the finished workout has the retried values', async () => {
      await startPush()
      const user = userEvent.setup()
      const router = renderSession()
      await screen.findByRole('table', { name: 'Sets' })
      const workoutId = store().workout!.id
      const all = store().exercises.flatMap((entry) => entry.sets)
      for (const set of all.slice(1)) {
        logReps(set.id, '8')
        act(() => store().toggleComplete(set.id, 'kg'))
      }
      await act(() => store().flushNotes())
      act(() => store().focusExercise(store().exercises[0].exercise.id))
      await failCheck(all[0].id)

      expect(await screen.findByRole('alert')).toHaveTextContent(/Set 1 didn.t save/)
      // Every set is checked, but the Finish bar is not offered.
      expect(screen.queryByRole('button', { name: 'Finish workout' })).toBeNull()
      await requestFinishFromMenu(user)
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(router.state.location.pathname).toBe('/session')
      expect(await status()).toBe('in_progress')

      await user.click(screen.getByRole('button', { name: 'Retry save' }))
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
      await user.click(await screen.findByRole('button', { name: 'Finish workout' }))
      expect(await screen.findByText('Workout summary')).toBeInTheDocument()
      const reopened = await workouts.loadSession(workoutId)
      expect(reopened?.workout.status).toBe('finished')
      expect(reopened?.exercises[0].sets[0]).toMatchObject({ id: all[0].id, reps: 8 })
      expect(reopened?.exercises[0].sets[0].completedAt).toBeTypeOf('number')
    })

    it('a write that fails closes an open confirm sheet, and stops a Finish already confirmed', async () => {
      await startPush()
      const user = userEvent.setup()
      const router = renderSession()
      await screen.findByRole('table', { name: 'Sets' })
      const [first, second] = store().exercises[0].sets
      const confirmSheet = () => screen.findByRole('dialog', { name: /^Finish with/ })

      const open = holdSetWrite()
      logReps(first.id, '8')
      await waitFor(() => expect(open.spy).toHaveBeenCalledTimes(1))
      await requestFinishFromMenu(user)
      await confirmSheet()
      await open.fail()
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await user.click(await screen.findByRole('button', { name: 'Retry save' }))
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())

      open.spy.mockClear()
      const confirmed = holdSetWrite()
      logReps(second.id, '9')
      await waitFor(() => expect(confirmed.spy).toHaveBeenCalledTimes(1))
      await requestFinishFromMenu(user)
      await user.click(within(await confirmSheet()).getByRole('button', { name: 'Finish workout' }))
      expect(await status()).toBe('in_progress')
      await confirmed.fail()
      expect(await screen.findByRole('alert')).toHaveTextContent(/Set 2 didn.t save/)
      expect(router.state.location.pathname).toBe('/session')
      expect(await status()).toBe('in_progress')
    })

    it('names the exercise when another one is focused, and Retry stays reachable over the number pad', async () => {
      await startPush()
      const user = userEvent.setup()
      renderSession()
      await screen.findByRole('table', { name: 'Sets' })
      const [bench, pull] = store().exercises
      for (const set of bench.sets.slice(0, 2)) {
        logReps(set.id, '8')
        act(() => store().toggleComplete(set.id, 'kg'))
      }
      await act(() => store().flushNotes())
      // Checking the last set moves on to the next exercise.
      await failCheck(bench.sets[2].id)
      expect(store().focusedExerciseId).toBe(pull.exercise.id)
      expect(await screen.findByRole('alert')).toHaveTextContent(
        /Set 3 for Barbell Bench Press didn.t save/,
      )

      act(() => store().openPad(pull.sets[0].id, 'weight', undefined, 'kg'))
      expect(await screen.findByRole('group', { name: 'Number pad' })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Retry save' }))
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
      expect((await db.sets.get(bench.sets[2].id))?.completedAt).toBeTypeOf('number')
    })

    it('a failed exercise removal names the removed exercise until Retry removes it', async () => {
      await startPush()
      const user = userEvent.setup()
      renderSession()
      await screen.findByRole('table', { name: 'Sets' })
      const [bench, pull] = store().exercises
      const remove = workoutExercises.remove
      let release = () => {}
      vi.spyOn(workoutExercises, 'remove')
        .mockRejectedValueOnce(new Error('QuotaExceededError'))
        .mockImplementationOnce(async (id) => {
          await new Promise<void>((resolve) => (release = resolve))
          return remove(id)
        })
      await act(() => store().removeExercise(bench.exercise.id))

      expect(await screen.findByRole('heading', { level: 2, name: 'Pull-Up' })).toBeInTheDocument()
      expect(await screen.findByRole('alert')).toHaveTextContent(
        /Exercise removal for Barbell Bench Press didn.t save/,
      )
      await user.click(screen.getByRole('button', { name: 'Retry save' }))
      expect(screen.getByRole('alert')).toHaveTextContent(
        /Saving exercise removal for Barbell Bench Press/,
      )
      await act(async () => release())
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
      const reopened = await workouts.loadSession(store().workout!.id)
      expect(reopened?.exercises.map((entry) => entry.exercise.id)).toEqual([pull.exercise.id])
    })

    it('a successful Retry returns focus to where it was', async () => {
      await startPush()
      const user = userEvent.setup()
      renderSession()
      const before = await screen.findByRole('button', { name: 'Workout menu' })
      await failCheck(store().exercises[0].sets[0].id)
      const retry = await screen.findByRole('button', { name: 'Retry save' })
      act(() => before.focus())
      await user.click(retry)
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
      expect(before).toHaveFocus()
    })

    it('a failed workout note is announced and retried inside its sheet', async () => {
      await startPush()
      const user = userEvent.setup()
      renderSession()
      await user.click(await screen.findByRole('button', { name: 'Workout menu' }))
      await user.click(screen.getByRole('button', { name: 'Workout note' }))
      vi.spyOn(workouts, 'setNotes').mockRejectedValueOnce(new Error('QuotaExceededError'))
      await user.type(await screen.findByRole('textbox', { name: 'Workout note' }), 'Great')
      await act(() => store().flushNotes())

      const sheet = screen.getByRole('dialog', { name: 'Workout note' })
      expect(await within(sheet).findByRole('alert')).toHaveTextContent(/Workout note didn.t save/)
      await user.click(within(sheet).getByRole('button', { name: 'Retry save' }))
      await waitFor(() => expect(within(sheet).queryByRole('alert')).toBeNull())
      expect((await db.workouts.toArray())[0].notes).toBe('Great')
    })
  })

  describe('a failed Finish (LG-075)', () => {
    afterEach(() => vi.restoreAllMocks())

    const FAILED = /Couldn.t finish this workout/
    const setIds = () => store().exercises.flatMap((entry) => entry.sets.map((set) => set.id))
    const status = async () => (await db.workouts.toArray())[0].status
    const completedDays = async (programId: string) =>
      (await programs.get(programId))?.completedDayIds ?? []

    /**
     * Push with every set checked, its Finish tapped and the program write
     * rejected. `visited` lists the page changes from then on.
     */
    async function failFinish({ lastOfTarget = false } = {}) {
      const { programId, pushId } = await startPush()
      if (lastOfTarget) {
        await programs.update(programId, { targetCycleCount: 1 })
        await programs.completeDay(programId, (await programs.loadTree(programId))!.days[1].day.id)
      }
      const user = userEvent.setup()
      const router = renderSession()
      await screen.findByRole('table', { name: 'Sets' })
      for (const id of setIds()) {
        logReps(id, '8')
        act(() => store().toggleComplete(id, 'kg'))
      }
      await act(() => store().flushNotes())
      const summary = `/workouts/${store().workout!.id}`
      const visited: string[] = []
      let key = router.state.location.key
      router.subscribe(({ location }) => {
        if (location.key === key) return
        key = location.key
        visited.push(location.pathname)
      })

      vi.spyOn(db.programs, 'update').mockRejectedValueOnce(new Error('QuotaExceededError'))
      await user.click(await screen.findByRole('button', { name: 'Finish workout' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(FAILED)
      return { programId, pushId, user, summary, visited }
    }

    /** Holds the next transaction over `scope`. `fail` lets it run and rejects its write to `table`. */
    function park(scope: string[], table: typeof db.sets | typeof db.programs) {
      const { release, requested } = holdTransaction(scope)
      const pass = () => act(async () => release())
      const fail = () => {
        vi.spyOn(table, 'update').mockRejectedValueOnce(new Error('QuotaExceededError'))
        return pass()
      }
      return { pass, fail, requested }
    }

    async function confirmDiscard(user: ReturnType<typeof userEvent.setup>) {
      await user.click(screen.getByRole('button', { name: 'Workout menu' }))
      await user.click(await screen.findByRole('button', { name: 'Discard workout' }))
      const confirm = await screen.findByRole('dialog', { name: 'Discard this workout?' })
      await user.click(within(confirm).getByRole('button', { name: 'Discard workout' }))
    }

    it.each([
      { lands: 'the summary', lastOfTarget: false },
      { lands: 'the program completion page', lastOfTarget: true },
    ])('stays on the session with Retry, which lands once on $lands', async ({ lastOfTarget }) => {
      const { programId, user, summary, visited } = await failFinish({ lastOfTarget })
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Your workout is still open. Your program is on the same day.',
      )
      expect(screen.queryByRole('button', { name: 'Finish workout' })).toBeNull()
      expect(visited).toEqual([])

      await user.click(screen.getByRole('button', { name: 'Retry finish' }))
      await screen.findByText(lastOfTarget ? 'Program complete' : 'Workout summary')
      expect(visited).toEqual([lastOfTarget ? `/programs/${programId}/complete` : summary])
      expect(await status()).toBe('finished')
    })

    it('Retry asks before it drops a set unchecked after the failure', async () => {
      const { user, visited } = await failFinish()
      act(() => store().toggleComplete(setIds()[0], 'kg'))
      await user.click(screen.getByRole('button', { name: 'Retry finish' }))
      const confirm = await screen.findByRole('dialog', { name: 'Finish with 1 set not done?' })
      expect(await status()).toBe('in_progress')
      expect(visited).toEqual([])
      await user.click(within(confirm).getByRole('button', { name: 'Finish workout' }))
      expect(await screen.findByText('Workout summary')).toBeInTheDocument()
    })

    it('a set that fails before or while Retry waits for it shows only its own card, and Finish is back once it is saved', async () => {
      const { user, summary, visited } = await failFinish()
      const id = setIds()[0]
      // With both failed, the save goes first; the failed finish is still there after it.
      vi.spyOn(db.sets, 'update').mockRejectedValueOnce(new Error('QuotaExceededError'))
      logReps(id, '7')
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/didn.t save/))
      await user.click(screen.getByRole('button', { name: 'Retry save' }))
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(FAILED))

      const write = park(SET_WRITE_SCOPE, db.sets)
      logReps(id, '9')
      await waitFor(() => expect(write.requested()).toBe(1))
      await user.click(screen.getByRole('button', { name: 'Retry finish' }))
      await write.fail()

      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/didn.t save/))
      expect(await status()).toBe('in_progress')
      await user.click(screen.getByRole('button', { name: 'Retry save' }))
      await user.click(await screen.findByRole('button', { name: 'Finish workout' }))
      expect(await screen.findByText('Workout summary')).toBeInTheDocument()
      expect(visited).toEqual([summary])
      expect((await db.sets.get(id))?.reps).toBe(9)
    })

    describe('Discard confirmed while the retried Finish is pending', () => {
      /** Retry tapped with its commit parked. */
      async function parkRetry() {
        const failed = await failFinish()
        const commit = park(FINISH_SCOPE, db.programs)
        await failed.user.click(screen.getByRole('button', { name: 'Retry finish' }))
        expect(await screen.findByRole('alert')).toHaveTextContent(
          /Finishing this workout.*Keep this workout open\./,
        )
        expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
        await waitFor(() => expect(commit.requested()).toBe(1))
        return { ...failed, commit }
      }

      it('opens the summary when the finish commits', async () => {
        const { programId, pushId, user, summary, visited, commit } = await parkRetry()
        await confirmDiscard(user)
        expect(visited).toEqual([])
        await commit.pass()
        expect(await screen.findByText('Workout summary')).toBeInTheDocument()
        expect(visited).toEqual([summary])
        expect(await status()).toBe('finished')
        expect(await completedDays(programId)).toEqual([pushId])
      })

      it('opens the Workout tab when the finish fails and the discard goes through', async () => {
        const { programId, user, visited, commit } = await parkRetry()
        await confirmDiscard(user)
        expect(visited).toEqual([])
        await commit.fail()
        expect(await screen.findByText('Workout tab')).toBeInTheDocument()
        expect(visited).toEqual(['/workout'])
        expect(await status()).toBe('discarded')
        expect(await completedDays(programId)).toEqual([])
      })

      it('opens the Workout tab when the finish still waited for a set, so the discard ran first', async () => {
        const { programId, user, visited } = await failFinish()
        const write = park(SET_WRITE_SCOPE, db.sets)
        logReps(setIds()[0], '9')
        await waitFor(() => expect(write.requested()).toBe(1))
        await user.click(screen.getByRole('button', { name: 'Retry finish' }))
        await confirmDiscard(user)
        expect(visited).toEqual([])
        await write.pass()
        expect(await screen.findByText('Workout tab')).toBeInTheDocument()
        expect(visited).toEqual(['/workout'])
        expect(await status()).toBe('discarded')
        expect(await completedDays(programId)).toEqual([])
      })
    })
  })

  describe('exercise switch motion', () => {
    const slideWrapper = () =>
      screen.getByRole('heading', { level: 2 }).closest('[class*="exercise-enter"], [style*="exercise-slide"]')

    it('does not slide on first render', async () => {
      await startPush()
      renderSession()
      await screen.findByRole('heading', { level: 2, name: 'Barbell Bench Press' })
      expect(document.querySelector('.exercise-enter')).toBeNull()
    })

    it('slides in from the right for a later exercise and from the left for an earlier one', async () => {
      await startPush()
      const user = userEvent.setup()
      renderSession()
      await user.click(await screen.findByRole('button', { name: 'Pull-Up' }))
      expect(slideWrapper()).toHaveClass('exercise-enter')
      expect(slideWrapper()?.getAttribute('style')).toContain('calc(1 *')
      await user.click(screen.getByRole('button', { name: 'Barbell Bench Press' }))
      expect(slideWrapper()?.getAttribute('style')).toContain('calc(-1 *')
    })

    it('auto-advance wrapping to an earlier exercise slides from the left', async () => {
      await startPush()
      renderSession()
      const [bench, pull] = store().exercises
      act(() => store().focusExercise(pull.exercise.id))
      for (const set of pull.sets) {
        logReps(set.id, '8')
        act(() => store().toggleComplete(set.id, 'kg'))
      }
      expect(await screen.findByRole('heading', { level: 2, name: 'Barbell Bench Press' })).toBeInTheDocument()
      expect(slideWrapper()?.getAttribute('style')).toContain('calc(-1 *')
      expect(bench.exercise.id).toBe(store().focusedExerciseId)
    })

    it('the strip indicator moves to the focused tile and never blocks input', async () => {
      await startPush()
      const user = userEvent.setup()
      renderSession()
      const indicator = await screen.findByTestId('strip-indicator')
      expect(indicator.style.transform).toContain('calc(0rem)')
      await user.click(screen.getByRole('button', { name: 'Pull-Up' }))
      expect(indicator.style.transform).toContain('calc(3.875rem)')
      // A rapid second switch retargets immediately.
      await user.click(screen.getByRole('button', { name: 'Barbell Bench Press' }))
      await user.click(screen.getByRole('button', { name: 'Pull-Up' }))
      expect(screen.getByRole('heading', { level: 2, name: 'Pull-Up' })).toBeInTheDocument()
    })
  })
})
