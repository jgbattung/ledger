import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/db/ledger'
import { resetDb } from '@/db/test-utils'
import { sets } from '@/db/repos/sets'
import { workouts } from '@/db/repos/workouts'
import { LastExerciseError, workoutExercises } from '@/db/repos/workoutExercises'
import { useSessionStore } from '@/stores/sessionStore'
import { __resetRestTimerForTests, useRestTimerStore } from '@/stores/restTimerStore'
import { exercise, seedProgram } from '@/workouts/test-fixtures'
import { exerciseName } from '@/programs/model'
import { useCustomExerciseStore } from '@/stores/customExerciseStore'
import type { PadKey } from '@/workouts/model'

const store = () => useSessionStore.getState()
const settle = async () => {
  await store().flushNotes()
}

async function startPush() {
  const seeded = await seedProgram()
  await store().start(seeded.programId, seeded.pushId)
  return seeded
}

describe('sessionStore', () => {
  beforeEach(async () => {
    await resetDb()
    store().reset()
  })

  afterEach(() => {
    vi.useRealTimers()
    __resetRestTimerForTests()
  })

  it('starts empty and hydrates to no workout', async () => {
    expect(store().workout).toBeNull()
    await store().hydrate()
    expect(store().hydrated).toBe(true)
    expect(store().workout).toBeNull()
  })

  it('start loads the session and focuses the first exercise', async () => {
    await startPush()
    expect(store().workout?.name).toBe('Push')
    expect(store().exercises).toHaveLength(2)
    expect(store().focusedExerciseId).toBe(store().exercises[0].exercise.id)
  })

  it('hydrate twice for the same workout loads once', async () => {
    await startPush()
    const spy = vi.spyOn(workouts, 'loadSession')
    await Promise.all([store().hydrate(), store().hydrate()])
    await store().hydrate()
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()

    store().reset()
    const loadSpy = vi.spyOn(workouts, 'loadSession')
    await Promise.all([store().hydrate(), store().hydrate()])
    await store().hydrate()
    expect(loadSpy).toHaveBeenCalledTimes(1)
    loadSpy.mockRestore()
  })

  it('key presses update state synchronously and Dexie ends up with the last state', async () => {
    await startPush()
    const first = store().exercises[0].sets[0]
    store().openPad(first.id, 'weight', undefined, 'kg')
    for (const key of ['6', '2', '.', '5'] as const) store().padKey(key)
    expect(store().exercises[0].sets[0].weight).toBe(62.5)

    store().padNext()
    expect(store().pad?.entry.field).toBe('reps')
    store().padKey('8')
    store().padKey('fp')
    store().padKey('2')
    expect(store().exercises[0].sets[0]).toMatchObject({ reps: 8, partialReps: 2 })

    await settle()
    const stored = await db.sets.get(first.id)
    expect(stored).toMatchObject({ weight: 62.5, reps: 8, partialReps: 2 })
  })

  it('Next walks weight, reps, next set, then the next exercise (its warm-ups first)', async () => {
    await startPush()
    const [bench, fly] = store().exercises
    const last = bench.sets[bench.sets.length - 1]
    store().openPad(last.id, 'reps', undefined, 'kg')
    store().padNext()
    expect(store().pad).toMatchObject({ setId: fly.warmups[0].id })
    expect(store().pad?.entry.field).toBe('weight')
    expect(store().focusedExerciseId).toBe(fly.exercise.id)
  })

  it('Next after the very last field closes the pad', async () => {
    await startPush()
    const fly = store().exercises[1]
    store().openPad(fly.sets[fly.sets.length - 1].id, 'reps', undefined, 'kg')
    store().padNext()
    expect(store().pad).toBeNull()
  })

  it('checking a set with 0 reps opens the pad on reps instead of stamping', async () => {
    await startPush()
    const onSetCompleted = vi.fn()
    useRestTimerStore.setState({ onSetCompleted })
    const first = store().exercises[0].sets[0]
    store().toggleComplete(first.id, 'kg')
    expect(store().exercises[0].sets[0].completedAt).toBeUndefined()
    expect(store().pad).toMatchObject({ setId: first.id })
    expect(store().pad?.entry.field).toBe('reps')
    expect(onSetCompleted).not.toHaveBeenCalled()
  })

  it('calls onSetCompleted once per stamp and not on uncheck', async () => {
    await startPush()
    const onSetCompleted = vi.fn()
    useRestTimerStore.setState({ onSetCompleted })
    const entry = store().exercises[0]
    const first = entry.sets[0]
    store().openPad(first.id, 'reps', undefined, 'kg')
    store().padKey('8')
    store().closePad()

    store().toggleComplete(first.id, 'kg')
    expect(onSetCompleted).toHaveBeenCalledTimes(1)
    expect(onSetCompleted).toHaveBeenCalledWith(entry.exercise.id)
    store().toggleComplete(first.id, 'kg')
    expect(onSetCompleted).toHaveBeenCalledTimes(1)
    await settle()
    expect((await db.sets.get(first.id))?.completedAt).toBeUndefined()
  })

  it('clearing the reps of a checked set unchecks it', async () => {
    await startPush()
    const first = store().exercises[0].sets[0]
    store().openPad(first.id, 'reps', undefined, 'kg')
    store().padKey('8')
    store().toggleComplete(first.id, 'kg')
    expect(store().exercises[0].sets[0].completedAt).toBeTypeOf('number')
    store().openPad(first.id, 'reps', undefined, 'kg')
    store().padKey('back')
    expect(store().exercises[0].sets[0].completedAt).toBeUndefined()
    await settle()
    expect((await db.sets.get(first.id))?.completedAt).toBeUndefined()
  })

  it('setRir round-trips 6+', async () => {
    await startPush()
    const first = store().exercises[0].sets[0]
    store().setRir(first.id, 6, true)
    await settle()
    expect(await db.sets.get(first.id)).toMatchObject({ rir: 6, rirIsPlus: true })
  })

  it('addSet appends with a safe orderIndex and removeSet renumbers via memory', async () => {
    await startPush()
    const bench = store().exercises[0]
    store().removeSet(bench.sets[1].id)
    await store().addSet(bench.exercise.id)
    expect(store().exercises[0].sets.map((s) => s.orderIndex)).toEqual([0, 2, 3])
    await settle()
    expect((await db.sets.get(bench.sets[1].id))?.deletedAt).toBeTypeOf('number')
  })

  it('removing a set right after checking it keeps it removed once the queue settles', async () => {
    await startPush()
    const bench = store().exercises[0]
    const first = bench.sets[0]
    store().openPad(first.id, 'reps', undefined, 'kg')
    store().padKey('8')
    store().toggleComplete(first.id, 'kg')
    store().removeSet(first.id)
    await settle()

    expect(store().exercises[0].sets.map((s) => s.id)).toEqual(bench.sets.slice(1).map((s) => s.id))
    expect(store().error).toBeNull()
    expect((await db.sets.get(first.id))?.deletedAt).toBeTypeOf('number')
  })

  it('debounces notes by 400ms and flushes on finish', async () => {
    await startPush()
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    const bench = store().exercises[0]
    store().setExerciseNote(bench.exercise.id, 'a')
    store().setExerciseNote(bench.exercise.id, 'ab')
    store().setWorkoutNote('felt good')
    await wait(150)
    expect((await db.workoutExercises.get(bench.exercise.id))?.notes).toBeUndefined()
    await wait(450)
    await settle()
    expect((await db.workoutExercises.get(bench.exercise.id))?.notes).toBe('ab')
    expect((await db.workouts.get(store().workout!.id))?.notes).toBe('felt good')

    store().setExerciseNote(bench.exercise.id, 'final')
    const id = store().workout!.id
    await store().finish()
    expect((await db.workoutExercises.get(bench.exercise.id))?.notes).toBe('final')
    expect((await db.workouts.get(id))?.status).toBe('finished')
    expect(store().workout).toBeNull()
  })

  it('survives a reload: a fresh store hydrates the persisted state', async () => {
    await startPush()
    const first = store().exercises[0].sets[0]
    store().openPad(first.id, 'weight', undefined, 'kg')
    store().padKey('7')
    store().padKey('5')
    await settle()

    store().reset()
    expect(store().workout).toBeNull()
    await store().hydrate()
    expect(store().exercises[0].sets[0].weight).toBe(75)
  })

  it('discard clears the session and marks the workout discarded', async () => {
    await startPush()
    const id = store().workout!.id
    await store().discard()
    expect((await db.workouts.get(id))?.status).toBe('discarded')
    expect(store().workout).toBeNull()
  })

  it('swap refreshes the exercise and keeps focus', async () => {
    await startPush()
    const bench = store().exercises[0]
    await store().swap(bench.exercise.id, { source: 'db', exerciseId: 'db-press' }, 'keep')
    expect(store().exercises[0].exercise.exerciseRef.exerciseId).toBe('db-press')
    expect(store().exercises[0].exercise.swappedFrom?.exerciseId).toBe('bench')
  })

  it('a deleted custom exercise in the program day is still started, named and loggable (LIB-7, decision C)', async () => {
    const row = await useCustomExerciseStore.getState().create({
      name: 'SSB Squat',
      primaryMuscles: ['quads'],
      secondaryMuscles: [],
      mechanic: 'compound',
    })
    const customRef = { source: 'custom' as const, exerciseId: row.id }
    await useCustomExerciseStore.getState().remove(row.id)
    const seeded = await seedProgram([{ ...exercise('bench'), exerciseRef: customRef }])
    await store().start(seeded.programId, seeded.pushId)

    const entry = store().exercises[0]
    expect(entry.exercise.exerciseRef).toEqual(customRef)
    expect(exerciseName(entry.exercise.exerciseRef)).toBe('SSB Squat')
    const set = entry.sets[0]
    store().openPad(set.id, 'reps', undefined, 'kg')
    store().padKey('8')
    store().toggleComplete(set.id, 'kg')
    await store().finish()
    expect((await db.sets.get(set.id))?.completedAt).not.toBeNull()
  })

  it('loads previous sets from the newest finished workout', async () => {
    const seeded = await seedProgram()
    await store().start(seeded.programId, seeded.pushId)
    const first = store().exercises[0].sets[0]
    store().openPad(first.id, 'weight', undefined, 'kg')
    store().padKey('6')
    store().padKey('0')
    store().padNext()
    store().padKey('8')
    store().closePad()
    store().toggleComplete(first.id, 'kg')
    await store().finish()

    await store().start(seeded.programId, seeded.pullId)
    await store().finish()
    await store().start(seeded.programId, seeded.pushId)
    const previous = store().previousByExercise[store().exercises[0].exercise.id]
    expect(previous[0]).toMatchObject({ weight: 60, reps: 8 })
  })

  describe('auto-advance on the last set', () => {
    function logAndCheck(setId: string) {
      store().openPad(setId, 'reps', undefined, 'kg')
      store().padKey('8')
      store().toggleComplete(setId, 'kg')
    }

    it('does not advance when a non-final set is checked, or when a set is unchecked', async () => {
      await startPush()
      const [bench] = store().exercises
      logAndCheck(bench.sets[0].id)
      expect(store().focusedExerciseId).toBe(bench.exercise.id)
      store().toggleComplete(bench.sets[0].id, 'kg')
      expect(store().focusedExerciseId).toBe(bench.exercise.id)
    })

    it('moves focus to the next exercise and closes the pad on the last set', async () => {
      await startPush()
      const [bench, fly] = store().exercises
      bench.sets.slice(0, -1).forEach((row) => logAndCheck(row.id))
      store().openPad(bench.sets[bench.sets.length - 1].id, 'reps', undefined, 'kg')
      store().padKey('8')
      expect(store().pad).not.toBeNull()
      store().toggleComplete(bench.sets[bench.sets.length - 1].id, 'kg')
      expect(store().focusedExerciseId).toBe(fly.exercise.id)
      expect(store().pad).toBeNull()
    })

    it('wraps to the first incomplete exercise and stays put when all are done', async () => {
      await startPush()
      const [bench, fly] = store().exercises
      store().focusExercise(fly.exercise.id)
      fly.sets.forEach((row) => logAndCheck(row.id))
      expect(store().focusedExerciseId).toBe(bench.exercise.id)
      bench.sets.forEach((row) => logAndCheck(row.id))
      expect(store().focusedExerciseId).toBe(bench.exercise.id)
    })
  })

  describe('pause and resume', () => {
    const persisted = async () => {
      await store().flushNotes()
      return db.workouts.get(store().workout!.id)
    }

    it('pause persists pausedAt and survives a re-hydrate', async () => {
      await startPush()
      store().pause()
      const at = store().workout!.pausedAt!
      expect(at).toBeGreaterThan(0)
      expect((await persisted())?.pausedAt).toBe(at)
      store().reset()
      await store().hydrate()
      expect(store().workout?.pausedAt).toBe(at)
    })

    it('pausing twice keeps the first timestamp', async () => {
      await startPush()
      store().pause()
      const at = store().workout!.pausedAt
      store().pause()
      expect(store().workout?.pausedAt).toBe(at)
    })

    it('resume banks the closed pause and persists it', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(100_000)
      await startPush()
      store().pause()
      vi.setSystemTime(107_000)
      store().resume()
      expect(store().workout).toMatchObject({ pausedAt: null, pausedMs: 7_000 })
      expect(await persisted()).toMatchObject({ pausedAt: null, pausedMs: 7_000 })
    })

    it('checking a set while paused resumes the clock', async () => {
      await startPush()
      const [bench] = store().exercises
      store().pause()
      store().openPad(bench.sets[0].id, 'reps', undefined, 'kg')
      store().padKey('8')
      store().toggleComplete(bench.sets[0].id, 'kg')
      expect(store().workout?.pausedAt).toBeNull()
      expect((await persisted())?.pausedAt).toBeNull()
    })

    it('unchecking while paused does not resume', async () => {
      await startPush()
      const [bench] = store().exercises
      store().openPad(bench.sets[0].id, 'reps', undefined, 'kg')
      store().padKey('8')
      store().toggleComplete(bench.sets[0].id, 'kg')
      store().pause()
      store().toggleComplete(bench.sets[0].id, 'kg')
      expect(store().workout?.pausedAt).not.toBeNull()
    })

    it('opening the pad on an empty set while paused does not resume', async () => {
      await startPush()
      const [bench] = store().exercises
      store().pause()
      store().toggleComplete(bench.sets[0].id, 'kg')
      expect(store().workout?.pausedAt).not.toBeNull()
    })

    it('finish while paused records the folded pausedMs', async () => {
      await startPush()
      const id = store().workout!.id
      const startedAt = store().workout!.startedAt
      store().pause()
      await store().flushNotes()
      await db.workouts.update(id, { pausedAt: startedAt - 30_000 })
      store().reset()
      await store().hydrate()
      await store().finish()
      const row = await db.workouts.get(id)
      expect(row?.pausedAt).toBeNull()
      expect(row?.pausedMs).toBeGreaterThanOrEqual(30_000)
    })
  })

  describe('flush on pagehide and visibilitychange', () => {
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

    async function editThenLeave(leave: () => void) {
      await startPush()
      const bench = store().exercises[0]
      const first = bench.sets[0].id
      store().openPad(first, 'reps', undefined, 'kg')
      store().padKey('9')
      store().setExerciseNote(bench.exercise.id, 'last words')
      store().setWorkoutNote('session')
      leave()
      // Far less than the 400ms note debounce, and no flushNotes() call.
      await wait(80)
      expect((await db.sets.get(first))?.reps).toBe(9)
      expect((await db.workoutExercises.get(bench.exercise.id))?.notes).toBe('last words')
      expect((await db.workouts.get(store().workout!.id))?.notes).toBe('session')
    }

    it('persists the last edit and pending notes on pagehide', async () => {
      await editThenLeave(() => window.dispatchEvent(new Event('pagehide')))
    })

    it('persists them when the tab becomes hidden', async () => {
      const original = Object.getOwnPropertyDescriptor(document, 'visibilityState')
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
      try {
        await editThenLeave(() => document.dispatchEvent(new Event('visibilitychange')))
      } finally {
        if (original) Object.defineProperty(document, 'visibilityState', original)
        else delete (document as unknown as Record<string, unknown>).visibilityState
      }
    })

    it('does nothing harmful when there is nothing pending', async () => {
      await startPush()
      expect(() => store().flushPending()).not.toThrow()
    })
  })

  describe('note journal (reload safety)', () => {
    const KEY = 'ledger.pendingNotes'

    it('mirrors a pending note to localStorage and drops it once saved', async () => {
      await startPush()
      const bench = store().exercises[0].exercise.id
      store().setExerciseNote(bench, 'draft')
      expect(JSON.parse(localStorage.getItem(KEY)!).notes[bench]).toBe('draft')
      await store().flushNotes()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(localStorage.getItem(KEY)).toBeNull()
    })

    it('replays a journalled note on the next hydrate when the write never landed', async () => {
      await startPush()
      const workoutId = store().workout!.id
      const bench = store().exercises[0].exercise.id
      localStorage.setItem(KEY, JSON.stringify({ workoutId, notes: { [bench]: 'rescued', workout: 'also' } }))
      store().reset()
      localStorage.setItem(KEY, JSON.stringify({ workoutId, notes: { [bench]: 'rescued', workout: 'also' } }))
      await store().hydrate()
      expect(store().exercises[0].exercise.notes).toBe('rescued')
      expect(store().workout?.notes).toBe('also')
      expect((await db.workoutExercises.get(bench))?.notes).toBe('rescued')
      expect(localStorage.getItem(KEY)).toBeNull()
    })

    it('ignores a journal that belongs to another workout', async () => {
      await startPush()
      const bench = store().exercises[0].exercise.id
      store().reset()
      localStorage.setItem(KEY, JSON.stringify({ workoutId: 'someone-else', notes: { [bench]: 'x' } }))
      await store().hydrate()
      expect(store().exercises[0].exercise.notes).toBeUndefined()
      expect(localStorage.getItem(KEY)).toBeNull()
    })
  })
  describe('rest timer lifecycle', () => {
    const REST_KEY = 'ledger-rest-timer'
    const rest = () => useRestTimerStore.getState()

    async function startRest() {
      await startPush()
      rest().start(120)
      expect(rest().endsAt).not.toBeNull()
    }

    it('finish clears the running rest timer', async () => {
      await startRest()
      await store().finish()
      expect(rest().endsAt).toBeNull()
      expect(localStorage.getItem(REST_KEY)).toBeNull()
    })

    it('discard clears the running rest timer', async () => {
      await startRest()
      await store().discard()
      expect(rest().endsAt).toBeNull()
      expect(localStorage.getItem(REST_KEY)).toBeNull()
    })

    it('reset clears the running rest timer', async () => {
      await startRest()
      store().reset()
      expect(rest().endsAt).toBeNull()
      expect(localStorage.getItem(REST_KEY)).toBeNull()
    })

    it('pausing and resuming the workout clock leaves the rest running', async () => {
      await startRest()
      const endsAt = rest().endsAt
      store().pause()
      expect(store().workout?.pausedAt).toBeDefined()
      expect(rest().endsAt).toBe(endsAt)
      store().resume()
      expect(rest().endsAt).toBe(endsAt)
      expect(localStorage.getItem(REST_KEY)).not.toBeNull()
    })

    it('hydrating with no in-progress workout clears a stored timer', async () => {
      localStorage.setItem(
        REST_KEY,
        JSON.stringify({ workoutId: 'gone', endsAt: Date.now() + 60_000, totalSeconds: 60 }),
      )
      __resetRestTimerForTests()
      expect(rest().endsAt).not.toBeNull()
      await store().hydrate()
      expect(rest().endsAt).toBeNull()
      expect(localStorage.getItem(REST_KEY)).toBeNull()
    })

    it('hydrating the same workout keeps the timer', async () => {
      await startRest()
      const keep = rest().endsAt
      __resetRestTimerForTests() // reload: storage read at module load
      useSessionStore.setState({ hydrated: false, hydratedWorkoutId: null })
      await store().hydrate()
      expect(rest().endsAt).toBe(keep)
      expect(localStorage.getItem(REST_KEY)).not.toBeNull()
    })
  })
})

describe('sessionStore - L/R sets (LG-012)', () => {
  beforeEach(async () => {
    await resetDb()
    store().reset()
  })

  afterEach(() => {
    vi.useRealTimers()
    __resetRestTimerForTests()
  })

  const type = (...keys: Parameters<ReturnType<typeof store>['padKey']>[0][]) => {
    for (const key of keys) store().padKey(key)
  }

  it('typing L then R persists both sides and the aggregate', async () => {
    await startPush()
    const bench = store().exercises[0]
    store().setUnilateral(bench.exercise.id, true)
    const id = bench.sets[0].id

    store().openPad(id, 'weight', 'L', 'kg')
    type('2', '0')
    store().padNext()
    expect(store().pad?.entry).toMatchObject({ field: 'reps', side: 'L' })
    type('1', '2')
    store().padNext()
    expect(store().pad?.entry).toMatchObject({ field: 'weight', side: 'R' })
    type('2', '2')
    store().padNext()
    expect(store().pad?.entry).toMatchObject({ field: 'reps', side: 'R' })
    type('1', '0')

    expect(store().exercises[0].sets[0]).toMatchObject({ weight: 22, reps: 10 })
    await settle()
    const stored = await db.sets.get(id)
    expect(stored?.unilateral).toEqual({
      leftWeight: 20,
      leftReps: 12,
      rightWeight: 22,
      rightReps: 10,
    })
    expect(stored).toMatchObject({ weight: 22, reps: 10 })
    expect(stored?.partialReps).toBeUndefined()
  })

  it('stores a per-side partial and never a set-level one', async () => {
    await startPush()
    const bench = store().exercises[0]
    store().setUnilateral(bench.exercise.id, true)
    const id = bench.sets[0].id
    store().openPad(id, 'reps', 'R', 'kg')
    type('8', 'fp', '2')
    await settle()
    const stored = await db.sets.get(id)
    expect(stored?.unilateral).toMatchObject({ rightReps: 8, rightPartialReps: 2 })
    expect(stored?.partialReps).toBeUndefined()
  })

  it('checking an L/R set with one side empty opens the pad on that side', async () => {
    await startPush()
    const bench = store().exercises[0]
    store().setUnilateral(bench.exercise.id, true)
    const id = bench.sets[0].id
    store().toggleComplete(id, 'kg')
    expect(store().exercises[0].sets[0].completedAt).toBeUndefined()
    expect(store().pad?.entry).toMatchObject({ field: 'reps', side: 'L' })

    store().openPad(id, 'reps', 'L', 'kg')
    type('1', '0')
    store().toggleComplete(id, 'kg')
    expect(store().pad?.entry).toMatchObject({ field: 'reps', side: 'R' })
    type('9')
    store().toggleComplete(id, 'kg')
    expect(store().exercises[0].sets[0].completedAt).toBeTypeOf('number')
  })

  it('clearing a side reps unchecks the set', async () => {
    await startPush()
    const bench = store().exercises[0]
    store().setUnilateral(bench.exercise.id, true)
    const id = bench.sets[0].id
    store().openPad(id, 'reps', 'L', 'kg')
    type('1', '0')
    store().openPad(id, 'reps', 'R', 'kg')
    type('9')
    store().toggleComplete(id, 'kg')
    expect(store().exercises[0].sets[0].completedAt).toBeTypeOf('number')
    type('back')
    expect(store().exercises[0].sets[0].completedAt).toBeUndefined()
    await settle()
    expect((await db.sets.get(id))?.completedAt).toBeUndefined()
  })

  it('toggle on and off persists and closes the pad on that exercise', async () => {
    await startPush()
    const bench = store().exercises[0]
    const id = bench.sets[0].id
    store().openPad(id, 'weight', undefined, 'kg')
    type('2', '0')
    store().setUnilateral(bench.exercise.id, true)
    expect(store().pad).toBeNull()
    expect(store().exercises[0].sets.every((row) => row.unilateral != null)).toBe(true)
    await settle()
    expect((await db.sets.get(id))?.unilateral).toMatchObject({ leftWeight: 20, rightWeight: 20 })

    store().setUnilateral(bench.exercise.id, false)
    expect(store().exercises[0].sets.every((row) => row.unilateral == null)).toBe(true)
    await settle()
    const stored = await db.sets.get(id)
    expect(stored?.unilateral).toBeUndefined()
    expect(stored?.weight).toBe(20)
  })

  it('hydrate restores L/R sets', async () => {
    await startPush()
    const bench = store().exercises[0]
    store().setUnilateral(bench.exercise.id, true)
    store().openPad(bench.sets[0].id, 'weight', 'R', 'kg')
    type('3', '0')
    await settle()

    store().reset()
    await store().hydrate()
    expect(store().exercises[0].sets[0].unilateral).toMatchObject({ leftWeight: 0, rightWeight: 30 })
    expect(store().exercises[0].sets[0].weight).toBe(30)
  })

  it('typing right after turning L/R off persists the new values, not a stale merge', async () => {
    await startPush()
    const bench = store().exercises[0]
    const id = bench.sets[0].id
    store().setUnilateral(bench.exercise.id, true)
    await settle()

    // An L/R patch is still queued when L/R goes off and the merged row is edited.
    store().openPad(id, 'reps', 'L', 'kg')
    type('9')
    store().setUnilateral(bench.exercise.id, false)
    store().openPad(id, 'reps', undefined, 'kg')
    type('1', '1')

    expect(store().exercises[0].sets[0]).toMatchObject({ reps: 11 })
    expect(store().exercises[0].sets[0].unilateral).toBeUndefined()
    await settle()
    const stored = await db.sets.get(id)
    expect(stored?.unilateral).toBeUndefined()
    expect(stored?.reps).toBe(11)
  })

  it('a queued pre-toggle value survives turning L/R on and then off', async () => {
    await startPush()
    const bench = store().exercises[0]
    const id = bench.sets[0].id
    store().openPad(id, 'weight', undefined, 'kg')
    type('2', '5')
    store().setUnilateral(bench.exercise.id, true)
    await settle()
    expect(await db.sets.get(id)).toMatchObject({
      unilateral: { leftWeight: 25, rightWeight: 25 },
      weight: 25,
    })

    store().openPad(id, 'weight', 'R', 'kg')
    type('back', 'back', '3', '0')
    store().setUnilateral(bench.exercise.id, false)
    await settle()
    const stored = await db.sets.get(id)
    expect(stored?.unilateral).toBeUndefined()
    expect(stored?.weight).toBe(store().exercises[0].sets[0].weight)
  })

  it('typing right after turning L/R on persists the new side values', async () => {
    await startPush()
    const bench = store().exercises[0]
    const id = bench.sets[0].id
    store().openPad(id, 'weight', undefined, 'kg')
    type('2', '0')
    store().setUnilateral(bench.exercise.id, true)
    store().openPad(id, 'weight', 'R', 'kg')
    type('back', 'back', '2', '2')

    await settle()
    const stored = await db.sets.get(id)
    expect(stored?.unilateral).toMatchObject({ leftWeight: 20, rightWeight: 22 })
    expect(stored?.weight).toBe(22)
  })

  it('toggling L/R keeps a pad that is open on another exercise', async () => {
    await startPush()
    const [bench, fly] = store().exercises
    store().openPad(fly.sets[0].id, 'weight', undefined, 'kg')
    store().setUnilateral(bench.exercise.id, true)
    expect(store().pad?.setId).toBe(fly.sets[0].id)
    expect(store().exercises[1].sets.every((row) => row.unilateral == null)).toBe(true)
  })

  it('Next from the last L/R set right reps moves to the next exercise first warm-up', async () => {
    await startPush()
    const [bench, fly] = store().exercises
    store().setUnilateral(bench.exercise.id, true)
    const last = bench.sets.at(-1)!
    store().openPad(last.id, 'reps', 'R', 'kg')
    store().padNext()
    expect(store().pad?.setId).toBe(fly.warmups[0].id)
    expect(store().pad?.entry).toMatchObject({ field: 'weight' })
    expect(store().pad?.entry.side).toBeUndefined()
  })

  describe('toggle races (B1 re-verification)', () => {
    const fields = (row: { weight: number; reps: number; unilateral?: unknown } | undefined) => ({
      weight: row?.weight,
      reps: row?.reps,
      unilateral: row?.unilateral,
    })
    const memory = (exerciseIndex: number, setIndex: number) =>
      fields(store().exercises[exerciseIndex].sets[setIndex])
    const stored = async (id: string) => fields(await db.sets.get(id))

    it('on, off, on with a queued patch at every step ends with Dexie matching memory', async () => {
      await startPush()
      const bench = store().exercises[0]
      const id = bench.sets[0].id
      store().openPad(id, 'weight', undefined, 'kg')
      type('2', '0')
      store().setUnilateral(bench.exercise.id, true)
      store().openPad(id, 'reps', 'L', 'kg')
      type('9')
      store().setUnilateral(bench.exercise.id, false)
      store().openPad(id, 'reps', undefined, 'kg')
      type('1', '1')
      store().setUnilateral(bench.exercise.id, true)
      store().openPad(id, 'weight', 'R', 'kg')
      type('back', 'back', '2', '4')

      expect(memory(0, 0)).toMatchObject({ weight: 24, reps: 11 })
      await settle()
      expect(await stored(id)).toEqual(memory(0, 0))
    })

    it('typing on another exercise across a toggle keeps that exercise values', async () => {
      await startPush()
      const [bench, fly] = store().exercises
      const flyId = fly.sets[0].id
      store().openPad(flyId, 'weight', undefined, 'kg')
      type('1', '5')
      store().setUnilateral(bench.exercise.id, true)
      await settle()
      expect((await db.sets.get(flyId))?.weight).toBe(15)

      store().openPad(flyId, 'reps', undefined, 'kg')
      type('1', '2')
      store().setUnilateral(bench.exercise.id, false)
      type('back', '4')
      await settle()
      expect(await stored(flyId)).toEqual(memory(1, 0))
      expect(memory(1, 0)).toMatchObject({ weight: 15, reps: 14 })
    })

    it('no toggle: coalesced patches across sets all persist', async () => {
      await startPush()
      const [bench, fly] = store().exercises
      store().openPad(bench.sets[0].id, 'weight', undefined, 'kg')
      type('6', '0')
      store().openPad(fly.sets[0].id, 'weight', undefined, 'kg')
      type('1', '2')
      store().openPad(bench.sets[0].id, 'reps', undefined, 'kg')
      type('8')
      store().openPad(bench.sets[1].id, 'reps', undefined, 'kg')
      type('7')
      await settle()
      expect(await stored(bench.sets[0].id)).toEqual(memory(0, 0))
      expect(await stored(bench.sets[1].id)).toEqual(memory(0, 1))
      expect(await stored(fly.sets[0].id)).toEqual(memory(1, 0))
      expect(memory(0, 0)).toMatchObject({ weight: 60, reps: 8 })
    })

    it('a flush (tab hidden) right after turning L/R off keeps the typed value', async () => {
      await startPush()
      const bench = store().exercises[0]
      const id = bench.sets[0].id
      store().setUnilateral(bench.exercise.id, true)
      await settle()

      store().openPad(id, 'reps', 'L', 'kg')
      type('9')
      store().setUnilateral(bench.exercise.id, false)
      store().openPad(id, 'reps', undefined, 'kg')
      type('1', '1')
      store().flushPending()

      await settle()
      expect(memory(0, 0)).toMatchObject({ reps: 11, unilateral: undefined })
      expect(await stored(id)).toEqual(memory(0, 0))
    })

    it('a flush (tab hidden) right after turning L/R on keeps the aggregate consistent', async () => {
      await startPush()
      const bench = store().exercises[0]
      const id = bench.sets[0].id
      store().openPad(id, 'weight', undefined, 'kg')
      type('2', '0')
      store().setUnilateral(bench.exercise.id, true)
      store().openPad(id, 'weight', 'R', 'kg')
      type('back', 'back', '2', '2')
      store().flushPending()

      await settle()
      expect(memory(0, 0)).toMatchObject({ weight: 22 })
      expect(await stored(id)).toEqual(memory(0, 0))
    })

    it('a flush with no toggle still writes every pending entry', async () => {
      await startPush()
      const [bench, fly] = store().exercises
      store().openPad(bench.sets[0].id, 'weight', undefined, 'kg')
      type('6', '0')
      store().openPad(fly.sets[0].id, 'reps', undefined, 'kg')
      type('1', '2')
      store().flushPending()

      await settle()
      expect(await stored(bench.sets[0].id)).toEqual(memory(0, 0))
      expect(await stored(fly.sets[0].id)).toEqual(memory(1, 0))
      expect(memory(0, 0)).toMatchObject({ weight: 60 })
      expect(memory(1, 0)).toMatchObject({ reps: 12 })
    })

    it('a reload after a flush shows the memory state, cleared L/R fields included', async () => {
      await startPush()
      const bench = store().exercises[0]
      const id = bench.sets[0].id
      store().setUnilateral(bench.exercise.id, true)
      store().openPad(id, 'reps', 'L', 'kg')
      type('9')
      store().setUnilateral(bench.exercise.id, false)
      store().openPad(id, 'reps', undefined, 'kg')
      type('1', '1')
      store().flushPending()
      await settle()
      const before = memory(0, 0)

      store().reset()
      await store().hydrate()
      expect(memory(0, 0)).toEqual(before)
      expect(before).toMatchObject({ reps: 11, unilateral: undefined })
      expect('unilateral' in (await db.sets.get(id))!).toBe(false)
    })
  })
  describe('toggle as pending patches (phase 7 re-verification)', () => {
    const logged = (row: Record<string, unknown> | undefined) => ({
      weight: row?.weight,
      reps: row?.reps,
      partialReps: row?.partialReps,
      unilateral: row?.unilateral,
      rir: row?.rir,
      rirIsPlus: row?.rirIsPlus,
      completed: row?.completedAt != null,
      deleted: row?.deletedAt != null,
    })
    const expectDexieMatchesMemory = async (exerciseIndex: number) => {
      for (const row of store().exercises[exerciseIndex].sets) {
        expect(logged((await db.sets.get(row.id)) as unknown as Record<string, unknown>)).toEqual(
          logged(row as unknown as Record<string, unknown>),
        )
      }
    }
    const withPartial = async () => {
      await startPush()
      const bench = store().exercises[0]
      store().openPad(bench.sets[0].id, 'reps', undefined, 'kg')
      type('8', 'fp', '2')
      store().closePad()
      await settle()
      return bench
    }

    it('a flush in the middle of a toggle writes the converted rows and the toggle task no-ops', async () => {
      const bench = await withPartial()
      const spy = vi.spyOn(sets, 'patchMany')
      store().setUnilateral(bench.exercise.id, true)
      store().flushPending()
      await settle()

      const written = spy.mock.calls.map(([entries]) => entries.length)
      spy.mockRestore()
      expect(written[0]).toBe(bench.sets.length)
      expect(written.slice(1).every((count) => count === 0)).toBe(true)
      await expectDexieMatchesMemory(0)
      const stored = await db.sets.get(bench.sets[0].id)
      expect('partialReps' in stored!).toBe(false)
      expect(stored?.unilateral).toMatchObject({ leftPartialReps: 2, rightPartialReps: 2 })
    })

    it('a flush between two toggles and typing after them ends with Dexie matching memory', async () => {
      const bench = await withPartial()
      const id = bench.sets[0].id
      store().setUnilateral(bench.exercise.id, true)
      store().openPad(id, 'weight', 'L', 'kg')
      type('back', 'back', '2', '4')
      store().flushPending()
      store().setUnilateral(bench.exercise.id, false)
      store().openPad(id, 'reps', undefined, 'kg')
      type('1', '0')
      await settle()

      expect(store().exercises[0].sets[0]).toMatchObject({ weight: 24, reps: 10, partialReps: 2 })
      await expectDexieMatchesMemory(0)
    })

    it('toggling on and off twice before the queue drains keeps partials and the aggregate', async () => {
      const bench = await withPartial()
      store().setUnilateral(bench.exercise.id, true)
      store().setUnilateral(bench.exercise.id, false)
      store().setUnilateral(bench.exercise.id, true)
      store().setUnilateral(bench.exercise.id, false)
      await settle()

      expect(store().exercises[0].sets[0]).toMatchObject({ reps: 8, partialReps: 2 })
      expect(store().exercises[0].sets[0].unilateral).toBeUndefined()
      await expectDexieMatchesMemory(0)
      expect('unilateral' in (await db.sets.get(bench.sets[0].id))!).toBe(false)
    })

    it('typing on a converted set and then removing it still converts the other sets', async () => {
      await startPush()
      const bench = store().exercises[0]
      const [first, second] = bench.sets
      store().setUnilateral(bench.exercise.id, true)
      store().openPad(first.id, 'reps', 'R', 'kg')
      type('7')
      store().removeSet(first.id)
      store().openPad(second.id, 'reps', 'L', 'kg')
      type('9')
      await settle()

      expect((await db.sets.get(first.id))?.deletedAt).not.toBeNull()
      expect(store().exercises[0].sets.map((row) => row.id)).not.toContain(first.id)
      await expectDexieMatchesMemory(0)
      expect((await db.sets.get(second.id))?.unilateral).toMatchObject({ leftReps: 9 })
    })

    it('removing a converted set then flushing writes the rest and never resurrects it', async () => {
      await startPush()
      const bench = store().exercises[0]
      const [first] = bench.sets
      store().setUnilateral(bench.exercise.id, true)
      store().removeSet(first.id)
      store().flushPending()
      await settle()

      const removed = await db.sets.get(first.id)
      expect(removed?.deletedAt).not.toBeNull()
      expect(removed?.unilateral).toBeUndefined()
      await expectDexieMatchesMemory(0)
    })

    it('a failing toggle write reloads from Dexie and a later edit does not leave them apart', async () => {
      await startPush()
      const bench = store().exercises[0]
      const id = bench.sets[0].id
      const spy = vi.spyOn(sets, 'patchMany').mockRejectedValueOnce(new Error('QuotaExceededError'))
      store().setUnilateral(bench.exercise.id, true)
      store().openPad(id, 'weight', 'R', 'kg')
      type('back', 'back', '2', '2')
      await settle()
      spy.mockRestore()

      expect(store().error).toBe('QuotaExceededError')
      await expectDexieMatchesMemory(0)
    })

    // Known gap (pre-existing on main, logged for the Architect): a failed write reloads memory from
    // Dexie, but edits queued behind it still land, so Dexie ends up ahead of memory. Flip to `it` once fixed.
    it.fails('a toggle write that fails while the next edit is queued leaves Dexie matching memory', async () => {
      await startPush()
      const bench = store().exercises[0]
      const id = bench.sets[0].id
      let fail: (error: Error) => void = () => {}
      const spy = vi
        .spyOn(sets, 'patchMany')
        .mockImplementationOnce(() => new Promise<void>((_, reject) => (fail = reject)))
      store().setUnilateral(bench.exercise.id, true)
      await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1))
      store().openPad(id, 'weight', 'R', 'kg')
      type('back', 'back', '2', '2')
      fail(new Error('QuotaExceededError'))
      await settle()
      spy.mockRestore()

      expect(store().error).toBe('QuotaExceededError')
      await expectDexieMatchesMemory(0)
    })

    it('normal edits, RIR and completion never drop a field they did not touch', async () => {
      const bench = await withPartial()
      const id = bench.sets[0].id
      store().setRir(id, 2, true)
      store().toggleComplete(id, 'kg')
      store().openPad(id, 'weight', undefined, 'kg')
      type('back', 'back', '6', '0')
      await settle()

      expect(await db.sets.get(id)).toMatchObject({ weight: 60, reps: 8, partialReps: 2, rir: 2, rirIsPlus: true })
      expect((await db.sets.get(id))?.completedAt).toBeTypeOf('number')
      await expectDexieMatchesMemory(0)
    })

    it('RIR, completion and the other side on an L/R set keep every side value', async () => {
      const bench = await withPartial()
      const id = bench.sets[0].id
      store().setUnilateral(bench.exercise.id, true)
      store().setRir(id, 1, false)
      store().toggleComplete(id, 'kg')
      store().openPad(id, 'weight', 'R', 'kg')
      type('back', 'back', '2', '2')
      await settle()

      const stored = await db.sets.get(id)
      expect(stored?.unilateral).toMatchObject({ leftReps: 8, leftPartialReps: 2, rightWeight: 22, rightPartialReps: 2 })
      expect(stored).toMatchObject({ weight: 22, rir: 1 })
      expect(stored?.completedAt).toBeTypeOf('number')
      await expectDexieMatchesMemory(0)
    })
  })
})

describe('sessionStore - add and remove exercises (LG-013)', () => {
  const ref = (exerciseId: string) => ({ source: 'db' as const, exerciseId })

  beforeEach(async () => {
    await resetDb()
    store().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    __resetRestTimerForTests()
  })

  it('keeps the pick order when toggling and drops a ref when toggled again', () => {
    store().toggleAddPick(ref('a'))
    store().toggleAddPick(ref('b'))
    store().toggleAddPick(ref('c'))
    store().toggleAddPick(ref('b'))
    expect(store().addSelection.map((r) => r.exerciseId)).toEqual(['a', 'c'])
    store().setAddPosition({ kind: 'start' })
    store().clearAddPicks()
    expect(store().addSelection).toEqual([])
    expect(store().addPosition).toEqual({ kind: 'end' })
  })

  it('add focuses the first new exercise, shows its prefilled sets and clears the picks', async () => {
    await startPush()
    store().toggleAddPick(ref('curl'))
    store().toggleAddPick(ref('dip'))
    const ok = await store().addExercises(store().addSelection, { kind: 'start' })
    expect(ok).toBe(true)
    expect(store().exercises.map((e) => e.exercise.exerciseRef.exerciseId)).toEqual([
      'curl',
      'dip',
      'bench',
      'fly',
    ])
    expect(store().focusedExerciseId).toBe(store().exercises[0].exercise.id)
    expect(store().exercises[0].sets).toHaveLength(1)
    expect(store().previousByExercise[store().exercises[0].exercise.id]).toEqual([])
    expect(store().addSelection).toEqual([])
    expect(store().addPosition).toEqual({ kind: 'end' })
  })

  it('a failed add reports the error, keeps the picks and resolves false', async () => {
    await startPush()
    store().toggleAddPick(ref('bench'))
    const ok = await store().addExercises(store().addSelection, { kind: 'end' })
    expect(ok).toBe(false)
    expect(store().error).toMatch(/already/)
    expect(store().addSelection).toHaveLength(1)
    expect(store().exercises).toHaveLength(2)
  })

  it('reset and hydrating a different workout clear the add state', async () => {
    await startPush()
    store().toggleAddPick(ref('curl'))
    store().setAddPosition({ kind: 'start' })
    store().reset()
    expect(store().addSelection).toEqual([])
    expect(store().addPosition).toEqual({ kind: 'end' })

    // Hydrating a workout this store has not shown yet starts from a clean picker.
    store().toggleAddPick(ref('curl'))
    await store().hydrate()
    expect(store().workout).not.toBeNull()
    expect(store().addSelection).toEqual([])
  })

  describe('removeExercise', () => {
    async function startThree() {
      const seeded = await seedProgram([exercise('a'), exercise('b'), exercise('c')])
      await store().start(seeded.programId, seeded.pushId)
      return store().exercises.map((e) => e.exercise.id)
    }

    it('moves focus to the next exercise, else the previous', async () => {
      const [a, b, c] = await startThree()
      store().focusExercise(b)
      await store().removeExercise(b)
      expect(store().exercises.map((e) => e.exercise.id)).toEqual([a, c])
      expect(store().focusedExerciseId).toBe(c)

      await store().removeExercise(c)
      expect(store().focusedExerciseId).toBe(a)
      expect(store().exercises.map((e) => e.exercise.orderIndex)).toEqual([0])
    })

    it('keeps focus when a different exercise is removed', async () => {
      const [a, b] = await startThree()
      store().focusExercise(a)
      await store().removeExercise(b)
      expect(store().focusedExerciseId).toBe(a)
    })

    it('closes a pad on its sets and drops pending patches', async () => {
      const [a, b] = await startThree()
      const target = store().exercises[1].sets[0]
      store().focusExercise(b)
      store().openPad(target.id, 'reps', undefined, 'kg')
      store().padKey('8')
      const patchMany = vi.spyOn(sets, 'patchMany')
      await store().removeExercise(b)
      expect(store().pad).toBeNull()
      await store().flushNotes()
      const written = patchMany.mock.calls.flatMap(([entries]) => entries.map(([id]) => id))
      expect(written).not.toContain(target.id)
      expect((await db.sets.get(target.id))?.deletedAt).not.toBeNull()
      expect((await db.sets.get(target.id))?.reps).toBe(0)
      expect(store().exercises.map((e) => e.exercise.id)).toEqual([a, store().exercises[1].exercise.id])
    })

    it('cancels the note timer and unjournals the note', async () => {
      const [, b] = await startThree()
      store().setExerciseNote(b, 'draft')
      expect(localStorage.getItem('ledger.pendingNotes')).toContain('draft')
      const setNotes = vi.spyOn(workoutExercises, 'setNotes')
      await store().removeExercise(b)
      await new Promise((resolve) => setTimeout(resolve, 500))
      expect(setNotes).not.toHaveBeenCalled()
      expect(localStorage.getItem('ledger.pendingNotes')).toBeNull()
    })

    it('rejects for the last exercise without touching state', async () => {
      const seeded = await seedProgram([exercise('a')])
      await store().start(seeded.programId, seeded.pushId)
      const before = store().exercises
      await expect(store().removeExercise(before[0].exercise.id)).rejects.toBeInstanceOf(
        LastExerciseError,
      )
      expect(store().exercises).toBe(before)
      expect(store().error).toBeNull()
    })

    it('leaves the rest timer alone', async () => {
      const [a, b] = await startThree()
      const first = store().exercises[0].sets[0]
      store().openPad(first.id, 'reps', undefined, 'kg')
      store().padKey('8')
      store().closePad()
      store().toggleComplete(first.id, 'kg')
      const before = useRestTimerStore.getState().endsAt
      await store().removeExercise(a)
      expect(useRestTimerStore.getState().endsAt).toEqual(before)
      expect(store().exercises[0].exercise.id).toBe(b)
    })
  })
})

describe('sessionStore - added exercises behave like planned ones (LG-013 QA)', () => {
  const ref = (exerciseId: string) => ({ source: 'db' as const, exerciseId })
  // Earlier tests in this file replace onSetCompleted with a mock that the reset helper does not
  // restore; keep the real one (captured at collection time) so rest resolution is exercised.
  const realOnSetCompleted = useRestTimerStore.getState().onSetCompleted

  beforeEach(async () => {
    await resetDb()
    store().reset()
    useRestTimerStore.setState({ onSetCompleted: realOnSetCompleted })
  })

  afterEach(() => {
    vi.useRealTimers()
    __resetRestTimerForTests()
  })

  function logAndCheck(setId: string) {
    store().openPad(setId, 'reps', undefined, 'kg')
    store().padKey('8')
    store().toggleComplete(setId, 'kg')
  }

  const byRef = (exerciseId: string) =>
    store().exercises.find((e) => e.exercise.exerciseRef.exerciseId === exerciseId)!

  it('rest after an added exercise set uses the Settings default; a planned one keeps its target', async () => {
    await startPush()
    useRestTimerStore.getState().setDefaultSeconds(150)
    await store().addExercises([ref('curl')], { kind: 'end' })

    logAndCheck(byRef('curl').sets[0].id)
    expect(useRestTimerStore.getState().totalSeconds).toBe(150)

    logAndCheck(byRef('bench').sets[0].id)
    expect(useRestTimerStore.getState().totalSeconds).toBe(90)
  })

  it('checking the last set of the exercise before an added one advances onto it', async () => {
    await startPush()
    const [bench] = store().exercises
    await store().addExercises([ref('curl')], {
      kind: 'after',
      workoutExerciseId: bench.exercise.id,
    })
    store().focusExercise(bench.exercise.id)
    byRef('bench').sets.forEach((row) => logAndCheck(row.id))
    expect(store().focusedExerciseId).toBe(byRef('curl').exercise.id)
  })

  it('the wrap to the first incomplete exercise includes an added one', async () => {
    await startPush()
    await store().addExercises([ref('curl')], { kind: 'start' })
    // Finish the planned exercises first; the last check wraps back to the added one.
    byRef('bench').sets.forEach((row) => logAndCheck(row.id))
    store().focusExercise(byRef('fly').exercise.id)
    byRef('fly').sets.forEach((row) => logAndCheck(row.id))
    expect(store().focusedExerciseId).toBe(byRef('curl').exercise.id)
  })

  it('after a mix of adds and removes the store matches Dexie and focus is valid', async () => {
    const seeded = await seedProgram([exercise('a'), exercise('b'), exercise('c')])
    await store().start(seeded.programId, seeded.pushId)
    const [a, b] = store().exercises.map((e) => e.exercise.id)
    await store().addExercises([ref('m')], { kind: 'after', workoutExerciseId: a })
    await store().removeExercise(b)
    await store().addExercises([ref('s')], { kind: 'start' })
    store().focusExercise(a)
    await store().removeExercise(a)
    await store().addExercises([ref('z')], { kind: 'end' })

    const workoutId = store().workout!.id
    const persisted = await workoutExercises.listByWorkout(workoutId)
    expect(store().exercises.map((e) => [e.exercise.id, e.exercise.orderIndex])).toEqual(
      persisted.map((row) => [row.id, row.orderIndex]),
    )
    expect(persisted.map((row) => row.exerciseRef.exerciseId)).toEqual(['s', 'm', 'c', 'z'])
    expect(persisted.map((row) => row.orderIndex)).toEqual([0, 1, 2, 3])
    expect(store().exercises.map((e) => e.exercise.id)).toContain(store().focusedExerciseId)
  })

  it('re-adding a removed exercise gives it new sets and a new row', async () => {
    await startPush()
    const fly = byRef('fly')
    logAndCheck(fly.sets[0].id)
    await store().removeExercise(fly.exercise.id)
    expect(await store().addExercises([ref('fly')], { kind: 'end' })).toBe(true)
    const readded = byRef('fly')
    expect(readded.exercise.id).not.toBe(fly.exercise.id)
    expect(readded.sets).toHaveLength(1)
    expect(readded.sets[0].completedAt).toBeUndefined()
    expect(store().focusedExerciseId).toBe(readded.exercise.id)
  })
})

describe('sessionStore - warm-ups (LG-019)', () => {
  beforeEach(async () => {
    await resetDb()
    store().reset()
  })

  afterEach(() => {
    vi.useRealTimers()
    __resetRestTimerForTests()
  })

  const bench = () => store().exercises[0]
  const ramp = () => bench().warmups.map((row) => [row.weight, row.reps])
  const stored = async () =>
    (await workouts.loadSession(store().workout!.id))!.exercises[0].warmups.map((row) => [
      row.weight,
      row.reps,
    ])

  /** Types `kg` into set 1's weight through the pad. */
  function setFirstWeight(kg: string) {
    store().openPad(bench().sets[0].id, 'weight', undefined, 'kg')
    for (const key of kg) store().padKey(key as PadKey)
    store().closePad()
  }

  it('WARM-1 inline override: the count adds and removes warm-ups, re-ramped while none is checked', async () => {
    await startPush()
    setFirstWeight('100')

    await store().setWarmupCount(bench().exercise.id, 3, 'kg')
    expect(ramp()).toEqual([
      [50, 10],
      [70, 5],
      [85, 3],
    ])
    await settle()
    expect(await stored()).toEqual(ramp())

    await store().setWarmupCount(bench().exercise.id, 1, 'kg')
    expect(ramp()).toEqual([[60, 5]])
    await settle()
    expect(await stored()).toEqual([[60, 5]])
  })

  it('WARM-4: changing set 1 weight re-ramps every warm-up until one is checked', async () => {
    await startPush()
    const ids = bench().warmups.map((row) => row.id)
    // An edited warm-up is re-ramped too (decision 3).
    store().openPad(ids[1], 'weight', undefined, 'kg')
    for (const key of ['3', '3'] as const) store().padKey(key)
    store().closePad()

    setFirstWeight('100')
    expect(bench().warmups.map((row) => row.id)).toEqual(ids)
    expect(ramp()).toEqual([
      [50, 8],
      [75, 5],
    ])
    await settle()
    expect(await stored()).toEqual(ramp())

    store().toggleWarmup(ids[0], 'kg')
    setFirstWeight('140')
    expect(ramp()).toEqual([
      [50, 8],
      [75, 5],
    ])
    await settle()
    expect(await stored()).toEqual([
      [50, 8],
      [75, 5],
    ])
  })

  it('decision 2: only the check that leaves no unchecked warm-up starts a 60 s rest', async () => {
    await startPush()
    const onSetCompleted = vi.fn()
    useRestTimerStore.setState({ onSetCompleted })
    const [w1, w2] = bench().warmups

    store().toggleWarmup(w1.id, 'kg')
    expect(bench().warmups[0].completedAt).toBeTypeOf('number')
    expect(useRestTimerStore.getState().endsAt).toBeNull()

    store().toggleWarmup(w2.id, 'kg')
    expect(useRestTimerStore.getState().totalSeconds).toBe(60)
    expect(useRestTimerStore.getState().endsAt).toBeGreaterThan(Date.now() + 55_000)
    expect(onSetCompleted).not.toHaveBeenCalled()
    await settle()
    const persisted = await workouts.loadSession(store().workout!.id)
    expect(persisted!.exercises[0].warmups.every((row) => row.completedAt != null)).toBe(true)
  })

  it('checking the warm-up the pad is on closes the pad; checking another leaves it open', async () => {
    await startPush()
    const [w1, w2] = bench().warmups
    store().openPad(w1.id, 'reps', undefined, 'kg')

    store().toggleWarmup(w2.id, 'kg')
    expect(store().pad?.setId).toBe(w1.id)
    expect(store().pad?.entry.field).toBe('reps')

    store().toggleWarmup(w1.id, 'kg')
    expect(store().pad).toBeNull()
    // No key reaches the hidden checked warm-up.
    store().padKey('1')
    expect(bench().warmups[0].reps).toBe(w1.reps)
    expect(bench().warmups[0].completedAt).toBeTypeOf('number')
  })
})
