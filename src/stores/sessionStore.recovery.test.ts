import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { db } from '@/db/ledger'
import { FINISH_SCOPE, holdTransaction, resetDb } from '@/db/test-utils'
import { programs } from '@/db/repos/programs'
import { sets } from '@/db/repos/sets'
import { workouts } from '@/db/repos/workouts'
import { workoutExercises } from '@/db/repos/workoutExercises'
import type { ExerciseRef, Set as SetRecord } from '@/db/types'
import { useSessionStore } from '@/stores/sessionStore'
import { __resetRestTimerForTests, useRestTimerStore } from '@/stores/restTimerStore'
import { exercise, seedProgram } from '@/workouts/test-fixtures'
import type { PadKey } from '@/workouts/model'

/** The recovery contract of the store (LG-074). */
type Recovery = {
  saveIssue: {
    status: 'failed' | 'retrying'
    edit: { label: string; workoutExerciseId: string | null; exerciseRef?: ExerciseRef }
  } | null
  retrySave: () => Promise<boolean>
  /** A finish that failed (LG-075). */
  finishIssue: 'failed' | 'retrying' | null
}
const store = () => useSessionStore.getState() as ReturnType<typeof useSessionStore.getState> & Recovery

const JOURNAL_KEY = 'ledger.pendingNotes'
const journal = () =>
  (JSON.parse(localStorage.getItem(JOURNAL_KEY) ?? 'null') as { notes: Record<string, string> } | null)?.notes
const journalled = () => journal()?.workout

const quota = () => new Error('QuotaExceededError')

/** Lets IndexedDB and promise work run. Independent of faked setTimeout and Date. */
async function ticks(count = 50) {
  for (let i = 0; i < count; i += 1) await new Promise<void>((resolve) => setImmediate(resolve))
}

/** vi.waitFor would advance a faked setTimeout, and with it the note debounce. */
async function until(check: () => unknown) {
  const deadline = performance.now() + 1500
  for (;;) {
    try {
      await check()
      return
    } catch (error) {
      if (performance.now() > deadline) throw error
      await ticks(1)
    }
  }
}

type Gate = { pass: () => void; fail: () => void }
const gates: Gate[] = []

/**
 * Parks the next call of a repo write until the test lets it commit or rejects it.
 * With `committed` it writes first, and only its result waits.
 */
function hold<A extends unknown[], R>(
  spy: MockInstance<(...args: A) => Promise<R>>,
  real: (...args: A) => Promise<R>,
  committed = false,
): Gate {
  let pass = () => {}
  let fail = () => {}
  const opened = new Promise<void>((resolve, reject) => {
    pass = resolve
    fail = () => reject(quota())
  })
  opened.catch(() => {})
  spy.mockImplementationOnce(async (...args: A) => {
    const result = committed ? await real(...args) : undefined
    await opened
    return committed ? (result as R) : real(...args)
  })
  const gate = { pass, fail }
  gates.push(gate)
  return gate
}

const realPatchMany = sets.patchMany
const realAdd = sets.add
const realAddWarmup = sets.addWarmup
const realWorkoutNotes = workouts.setNotes
const realDiscard = workouts.discard
const realPause = workouts.pause
const realLoadSession = workouts.loadSession
const realInsert = workoutExercises.insert
const realSwap = workoutExercises.swap
const realPreviousSets = workouts.previousSets

const failedEdit = (label: string) => () =>
  expect(store().saveIssue).toMatchObject({ status: 'failed', edit: { label } })

async function startPush() {
  const seeded = await seedProgram()
  await store().start(seeded.programId, seeded.pushId)
  return store().exercises
}

function type(setId: string, field: 'weight' | 'reps', keys: string, side?: 'L' | 'R') {
  store().openPad(setId, field, side, 'kg')
  for (const key of keys) store().padKey(key as PadKey)
  store().closePad()
}

/** What a reopened workout shows: the live rows on disk. */
const onDisk = async (exerciseIndex: number) =>
  (await workouts.loadSession(store().workout!.id))!.exercises[exerciseIndex].sets

const logged = (rows: SetRecord[]) =>
  rows.map(({ id, weight, reps, partialReps, unilateral, completedAt }) => ({
    id,
    weight,
    reps,
    partialReps,
    unilateral,
    completedAt,
  }))

const expectDiskMatchesMemory = async (exerciseIndex: number) =>
  expect(logged(await onDisk(exerciseIndex))).toEqual(logged(store().exercises[exerciseIndex].sets))

const isLR = (rows: SetRecord[]) => rows.map((row) => row.unilateral != null)

/** Forced close and reopen: only localStorage and IndexedDB survive. */
async function coldReopen() {
  const saved = localStorage.getItem(JOURNAL_KEY)
  store().reset()
  if (saved !== null) localStorage.setItem(JOURNAL_KEY, saved)
  await store().hydrate()
}

describe('sessionStore - failed writes (LG-074)', () => {
  beforeEach(async () => {
    await resetDb()
    store().reset()
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    // A failed test must not leave a parked write blocking the next one.
    for (const gate of gates.splice(0)) gate.fail()
    await ticks()
    store().reset()
    __resetRestTimerForTests()
  })

  describe('set edits', () => {
    it('a rejected set write keeps every edit on screen, holds the ones behind it and lands them once on Retry', async () => {
      const [bench] = await startPush()
      const [first, second] = bench.sets
      const patchMany = vi.spyOn(sets, 'patchMany')
      const write = hold(patchMany, realPatchMany)
      type(first.id, 'reps', '8')
      store().toggleComplete(first.id, 'kg')
      await until(() => expect(patchMany).toHaveBeenCalledTimes(1))
      type(second.id, 'reps', '9')
      write.fail()

      await until(failedEdit('Set 1'))
      expect(store().saveIssue?.edit.workoutExerciseId).toBe(bench.exercise.id)
      expect(store().exercises[0].sets.map((row) => row.reps)).toEqual([8, 9, 0])
      expect(store().exercises[0].sets[0].completedAt).toBeTypeOf('number')
      await ticks()
      expect((await onDisk(0)).map((row) => row.reps)).toEqual([0, 0, 0])

      type(first.id, 'reps', '10')
      patchMany.mockClear()
      expect(await store().retrySave()).toBe(true)

      expect(store().saveIssue).toBeNull()
      expect(store().error).toBeNull()
      expect(store().exercises[0].sets.map((row) => row.reps)).toEqual([10, 9, 0])
      await expectDiskMatchesMemory(0)
      const written = patchMany.mock.calls.flatMap(([entries]) => entries.map(([id, f]) => [id, f.reps]))
      expect(written).toEqual([
        [first.id, 8],
        [second.id, 9],
        [first.id, 10],
      ])
      store().flushPending()
      await ticks()
      expect(patchMany).toHaveBeenCalledTimes(2)
    })

    it('one Retry saves a held uncheck, new reps and a new check, with the time of the last check', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(1_000_000)
      const [bench] = await startPush()
      const { id } = bench.sets[0]
      type(id, 'reps', '8')
      store().toggleComplete(id, 'kg')
      await store().flushNotes()

      vi.spyOn(sets, 'patchMany').mockRejectedValueOnce(quota())
      store().toggleComplete(id, 'kg')
      await until(failedEdit('Set 1'))
      type(id, 'reps', '6')
      vi.setSystemTime(2_000_000)
      store().toggleComplete(id, 'kg')
      vi.setSystemTime(3_000_000)

      expect(await store().retrySave()).toBe(true)
      expect(await db.sets.get(id)).toMatchObject({ reps: 6, completedAt: 2_000_000 })
      await expectDiskMatchesMemory(0)
    })

    it('retrying a check does not restart the rest timer', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(1_000_000)
      const [bench] = await startPush()
      vi.spyOn(sets, 'patchMany').mockRejectedValueOnce(quota())
      type(bench.sets[0].id, 'reps', '8')
      store().toggleComplete(bench.sets[0].id, 'kg')
      await until(failedEdit('Set 1'))
      const endsAt = useRestTimerStore.getState().endsAt
      expect(endsAt).toBe(1_090_000)

      vi.setSystemTime(1_030_000)
      expect(await store().retrySave()).toBe(true)
      expect(useRestTimerStore.getState().endsAt).toBe(endsAt)
    })
  })

  describe('workout timer', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(100_000)
    })

    async function expectSevenSecondPauseAfterRetry() {
      vi.setSystemTime(150_000)
      expect(await store().retrySave()).toBe(true)
      expect(store().workout).toMatchObject({ pausedAt: null, pausedMs: 7_000 })
      await coldReopen()
      expect(store().workout).toMatchObject({ pausedAt: null, pausedMs: 7_000 })
    }

    it('a rejected pause and the resume held behind it are saved with the times they were tapped', async () => {
      await startPush()
      vi.spyOn(workouts, 'pause').mockRejectedValueOnce(quota())
      store().pause()
      await until(failedEdit('Workout timer'))
      vi.setSystemTime(107_000)
      store().resume()
      await expectSevenSecondPauseAfterRetry()
    })

    it('a rejected resume is saved with the time it was tapped', async () => {
      await startPush()
      store().pause()
      await store().flushNotes()
      vi.spyOn(workouts, 'resume').mockRejectedValueOnce(quota())
      vi.setSystemTime(107_000)
      store().resume()
      await until(failedEdit('Workout timer'))
      await expectSevenSecondPauseAfterRetry()
    })
  })

  describe('notes', () => {
    const fakeDebounce = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const storedNote = async () => (await db.workouts.get(store().workout!.id))?.notes

    async function queueNote(text: string) {
      store().setWorkoutNote(text)
      await store().flushNotes()
    }

    async function failNote(text: string) {
      const setNotes = vi.spyOn(workouts, 'setNotes').mockRejectedValueOnce(quota())
      await queueNote(text)
      await until(failedEdit('Workout note'))
      setNotes.mockClear()
      return setNotes
    }

    it('a note rejected on Retry is kept and named, and a set edited after it waits for it', async () => {
      const [bench] = await startPush()
      const [first, second] = bench.sets
      const patchMany = vi.spyOn(sets, 'patchMany').mockRejectedValueOnce(quota())
      type(first.id, 'reps', '8')
      await until(failedEdit('Set 1'))
      await queueNote('felt heavy')
      type(second.id, 'reps', '9')
      type(second.id, 'reps', '7')

      vi.spyOn(workouts, 'setNotes').mockRejectedValueOnce(quota())
      expect(await store().retrySave()).toBe(false)
      expect(store().saveIssue).toMatchObject({ status: 'failed', edit: { label: 'Workout note' } })
      expect((await onDisk(0)).map((row) => row.reps)).toEqual([8, 0, 0])
      expect(store().workout?.notes).toBe('felt heavy')
      expect(journalled()).toBe('felt heavy')

      patchMany.mockClear()
      expect(await store().retrySave()).toBe(true)
      expect(await storedNote()).toBe('felt heavy')
      expect((await onDisk(0)).map((row) => row.reps)).toEqual([8, 7, 0])
      expect(patchMany).toHaveBeenCalledTimes(1)
      expect(journalled()).toBeUndefined()
    })

    describe('the same text typed again after another one', () => {
      /** Disk ends on note B with the final A rejected. */
      async function rejectTheFinalA() {
        const [bench] = await startPush()
        const [first, second, third] = bench.sets
        vi.spyOn(sets, 'patchMany').mockRejectedValueOnce(quota())
        type(first.id, 'reps', '8')
        await until(failedEdit('Set 1'))
        await queueNote('A')
        type(second.id, 'reps', '9')
        await queueNote('B')
        type(third.id, 'reps', '7')
        await queueNote('A')

        vi.spyOn(workouts, 'setNotes')
          .mockImplementationOnce(realWorkoutNotes)
          .mockImplementationOnce(realWorkoutNotes)
          .mockRejectedValueOnce(quota())
        expect(await store().retrySave()).toBe(false)
        expect(await storedNote()).toBe('B')
        expect(journalled()).toBe('A')
      }

      it('a reload restores the last text typed', async () => {
        await rejectTheFinalA()
        await coldReopen()
        expect(store().workout?.notes).toBe('A')
        expect(await storedNote()).toBe('A')
      })

      it('the next Retry saves it and clears the journal', async () => {
        await rejectTheFinalA()
        expect(await store().retrySave()).toBe(true)
        expect(await storedNote()).toBe('A')
        expect(journalled()).toBeUndefined()
      })
    })

    it('Retry right after correcting a failed note writes only the correction, once', async () => {
      await startPush()
      fakeDebounce()
      const setNotes = await failNote('A')
      store().setWorkoutNote('B')

      expect(await store().retrySave()).toBe(true)
      expect(await storedNote()).toBe('B')
      expect(journalled()).toBeUndefined()
      vi.advanceTimersByTime(1000)
      await ticks()
      expect(setNotes.mock.calls.map(([, text]) => text)).toEqual(['B'])
    })

    it('a correction that is rejected too stays on screen, journalled and retryable', async () => {
      await startPush()
      fakeDebounce()
      const setNotes = await failNote('A')
      store().setWorkoutNote('B')
      setNotes.mockRejectedValueOnce(quota())

      expect(await store().retrySave()).toBe(false)
      expect(store().saveIssue).toMatchObject({ status: 'failed', edit: { label: 'Workout note' } })
      expect(store().workout?.notes).toBe('B')
      expect(journalled()).toBe('B')

      expect(await store().retrySave()).toBe(true)
      expect(await storedNote()).toBe('B')
      expect(journalled()).toBeUndefined()
    })

    it('a note typed while Retry is writing is saved before Retry reports success', async () => {
      await startPush()
      fakeDebounce()
      const setNotes = await failNote('A')
      const write = hold(setNotes, realWorkoutNotes)
      const retry = store().retrySave()
      await until(() => expect(setNotes).toHaveBeenCalledTimes(1))
      store().setWorkoutNote('A and more')
      write.pass()

      expect(await retry).toBe(true)
      expect(await storedNote()).toBe('A and more')
      expect(journalled()).toBeUndefined()
      expect(store().saveIssue).toBeNull()
    })

    it('a flushed note leaves the journal, unless the same text was typed again since', async () => {
      await startPush()
      fakeDebounce()
      store().setWorkoutNote('A')
      store().flushPending()
      await until(async () => expect(await storedNote()).toBe('A'))
      await until(() => expect(journalled()).toBeUndefined())

      const write = hold(vi.spyOn(workouts, 'setNotes'), realWorkoutNotes)
      store().setWorkoutNote('C')
      store().flushPending()
      store().setWorkoutNote('CD')
      store().setWorkoutNote('C')
      write.pass()
      await until(async () => expect(await storedNote()).toBe('C'))
      await ticks()
      expect(journalled()).toBe('C')
    })

    describe('of an exercise', () => {
      const exerciseNotes = () => store().exercises.map((entry) => entry.exercise.notes)
      const storedNotes = async () =>
        (await workouts.loadSession(store().workout!.id))!.exercises.map((entry) => entry.exercise.notes)

      it('a rejected note stays with its exercise, and Retry saves the correction there', async () => {
        const [bench, fly] = await startPush()
        const setNotes = vi.spyOn(workoutExercises, 'setNotes').mockRejectedValueOnce(quota())
        store().setExerciseNote(bench.exercise.id, 'elbows out')
        store().focusExercise(fly.exercise.id)
        await store().flushNotes()

        expect(store().saveIssue).toEqual({
          status: 'failed',
          edit: {
            label: 'Exercise note',
            workoutExerciseId: bench.exercise.id,
            exerciseRef: { source: 'db', exerciseId: 'bench' },
          },
        })
        expect(exerciseNotes()).toEqual(['elbows out', undefined])
        expect(await storedNotes()).toEqual([undefined, undefined])
        expect(journal()).toEqual({ [bench.exercise.id]: 'elbows out' })

        setNotes.mockClear()
        store().setExerciseNote(bench.exercise.id, 'elbows in')
        expect(await store().retrySave()).toBe(true)
        expect(setNotes.mock.calls).toEqual([[bench.exercise.id, 'elbows in']])
        expect(journal()).toBeUndefined()
        await coldReopen()
        expect(exerciseNotes()).toEqual(['elbows in', undefined])
      })

      it('saving the workout note or the exercise note leaves the other one journalled', async () => {
        const [bench] = await startPush()
        vi.spyOn(workoutExercises, 'setNotes').mockRejectedValueOnce(quota())
        store().setWorkoutNote('tired')
        store().setExerciseNote(bench.exercise.id, 'elbows in')
        await store().flushNotes()
        expect(store().saveIssue?.edit.label).toBe('Exercise note')
        expect(await storedNote()).toBe('tired')
        expect(journal()).toEqual({ [bench.exercise.id]: 'elbows in' })

        vi.spyOn(workouts, 'setNotes').mockRejectedValueOnce(quota())
        store().setWorkoutNote('very tired')
        expect(await store().retrySave()).toBe(false)
        expect(store().saveIssue?.edit.label).toBe('Workout note')
        expect(await storedNotes()).toEqual(['elbows in', undefined])
        expect(journal()).toEqual({ workout: 'very tired' })

        expect(await store().retrySave()).toBe(true)
        expect(await storedNote()).toBe('very tired')
        expect(journal()).toBeUndefined()
      })
    })
  })

  describe('background flush', () => {
    it('a flush that fails keeps its edits for Retry', async () => {
      const [bench] = await startPush()
      vi.spyOn(sets, 'patchMany').mockRejectedValueOnce(quota())
      type(bench.sets[0].id, 'reps', '8')
      store().flushPending()

      await until(failedEdit('Set 1'))
      expect(store().exercises[0].sets[0].reps).toBe(8)
      expect(await store().retrySave()).toBe(true)
      expect((await onDisk(0))[0].reps).toBe(8)
    })

    it('an older write that fails after a flush saved a newer value is no failure and changes nothing', async () => {
      const [bench] = await startPush()
      const { id } = bench.sets[0]
      const patchMany = vi.spyOn(sets, 'patchMany')
      const older = hold(patchMany, realPatchMany)
      type(id, 'reps', '8')
      await until(() => expect(patchMany).toHaveBeenCalledTimes(1))
      type(id, 'reps', '9')
      store().flushPending()
      await until(async () => expect((await db.sets.get(id))?.reps).toBe(9))
      older.fail()
      await ticks()

      expect(store().error).toBeNull()
      expect(store().saveIssue).toBeNull()
      await store().flushNotes()
      expect((await db.sets.get(id))?.reps).toBe(9)
      expect(store().exercises[0].sets[0].reps).toBe(9)
    })

    it('Retry stays pending while a flush of the held edit runs, and keeps the edit when that flush rejects', async () => {
      const [bench] = await startPush()
      const patchMany = vi.spyOn(sets, 'patchMany').mockRejectedValueOnce(quota())
      type(bench.sets[0].id, 'reps', '8')
      await until(failedEdit('Set 1'))

      const flush = hold(patchMany, realPatchMany)
      store().flushPending()
      let outcome: boolean | 'pending' = 'pending'
      const retry = store()
        .retrySave()
        .then((saved) => (outcome = saved))
      await ticks()
      expect(outcome).toBe('pending')
      expect(store().saveIssue?.status).toBe('retrying')

      flush.fail()
      expect(await retry).toBe(false)
      expect(store().saveIssue).toMatchObject({ status: 'failed', edit: { label: 'Set 1' } })
      expect((await onDisk(0))[0].reps).toBe(0)
      expect(await store().retrySave()).toBe(true)
      expect((await onDisk(0))[0].reps).toBe(8)
    })

    it('hiding the tab while a check is being written commits that check once, whatever happens to a later edit', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(1_000_000)
      const [bench] = await startPush()
      const [first, second, third] = bench.sets
      const committed = async (id: string) => ({
        row: await db.sets.get(id),
        mark: await db.syncState.get(['sets', id]),
      })
      const patchMany = vi.spyOn(sets, 'patchMany')

      // Nothing edited since: no second write. A later edit that is flushed leaves the check alone.
      const firstCheck = hold(patchMany, realPatchMany)
      const firstFlush = hold(patchMany, realPatchMany)
      type(first.id, 'reps', '8')
      store().toggleComplete(first.id, 'kg')
      await until(() => expect(patchMany).toHaveBeenCalledTimes(1))
      store().flushPending()
      await ticks()
      expect(patchMany).toHaveBeenCalledTimes(1)
      type(second.id, 'reps', '9')
      store().flushPending()
      expect(patchMany).toHaveBeenCalledTimes(2)
      firstCheck.pass()
      await until(async () => expect((await db.sets.get(first.id))?.completedAt).toBe(1_000_000))
      const afterFirst = await committed(first.id)
      vi.setSystemTime(2_000_000)
      firstFlush.pass()
      await until(async () => expect((await db.sets.get(second.id))?.reps).toBe(9))
      await store().flushNotes()
      expect(await committed(first.id)).toEqual(afterFirst)

      // A later edit whose flush rejects after the check was committed: only that edit is held.
      patchMany.mockClear()
      const secondCheck = hold(patchMany, realPatchMany)
      const secondFlush = hold(patchMany, realPatchMany)
      store().toggleComplete(second.id, 'kg')
      await until(() => expect(patchMany).toHaveBeenCalledTimes(1))
      type(third.id, 'reps', '7')
      store().flushPending()
      secondCheck.pass()
      await until(async () => expect((await db.sets.get(second.id))?.completedAt).toBe(2_000_000))
      const afterSecond = await committed(second.id)
      vi.setSystemTime(3_000_000)
      secondFlush.fail()
      await until(failedEdit('Set 3'))
      expect(await store().retrySave()).toBe(true)
      expect((await db.sets.get(third.id))?.reps).toBe(7)
      expect(await committed(second.id)).toEqual(afterSecond)
    })
  })

  describe('rows', () => {
    it('retrying a failed Add set adds exactly one', async () => {
      const [bench] = await startPush()
      vi.spyOn(sets, 'add').mockRejectedValueOnce(quota())
      void store().addSet(bench.exercise.id)
      await until(failedEdit('New set'))
      expect(store().exercises[0].sets).toHaveLength(3)

      expect(await store().retrySave()).toBe(true)
      expect(store().exercises[0].sets).toHaveLength(4)
      await expectDiskMatchesMemory(0)
    })

    it('retrying a partly failed warm-up count creates only the missing rows', async () => {
      const [bench] = await startPush()
      expect(bench.warmups).toHaveLength(2)
      vi.spyOn(sets, 'addWarmup')
        .mockImplementationOnce(realAddWarmup)
        .mockRejectedValueOnce(quota())
      void store().setWarmupCount(bench.exercise.id, 5, 'kg')
      await until(failedEdit('Warm-ups'))

      expect(await store().retrySave()).toBe(true)
      const stored = (await workouts.loadSession(store().workout!.id))!.exercises[0].warmups
      expect(stored).toHaveLength(5)
      expect(logged(store().exercises[0].warmups)).toEqual(logged(stored))
    })

    describe('the alert after an unsaved edit was dropped with its exercise', () => {
      /** Leaves a timer write running, so every later edit waits behind it. */
      async function startWithPauseRunning() {
        const [bench, fly] = await startPush()
        const pause = vi.spyOn(workouts, 'pause')
        const timer = hold(pause, realPause)
        store().pause()
        await until(() => expect(pause).toHaveBeenCalledTimes(1))
        return { bench, fly, timer, patchMany: vi.spyOn(sets, 'patchMany').mockRejectedValueOnce(quota()) }
      }

      async function expectFlyNamedUntilSaved(
        { fly, patchMany }: Awaited<ReturnType<typeof startWithPauseRunning>>,
      ) {
        const edit = {
          label: 'Set 2',
          workoutExerciseId: fly.exercise.id,
          exerciseRef: { source: 'db', exerciseId: 'fly' },
        }
        await until(() => expect(store().saveIssue).toEqual({ status: 'failed', edit }))
        patchMany.mockClear()
        const write = hold(patchMany, realPatchMany)
        const retry = store().retrySave()
        await until(() => expect(patchMany).toHaveBeenCalledTimes(1))
        expect(store().saveIssue).toEqual({ status: 'retrying', edit })
        write.pass()
        expect(await retry).toBe(true)

        await coldReopen()
        expect(store().exercises.map((entry) => entry.exercise.id)).toEqual([fly.exercise.id])
        expect(store().exercises[0].sets.map((row) => row.reps)).toEqual([0, 9])
      }

      it('names the edit left in the batch they shared', async () => {
        const run = await startWithPauseRunning()
        type(run.bench.sets[0].id, 'reps', '8')
        type(run.fly.sets[1].id, 'reps', '9')
        void store().removeExercise(run.bench.exercise.id)
        run.timer.pass()
        await expectFlyNamedUntilSaved(run)
      })

      it('names a later edit whose background flush is rejected', async () => {
        const run = await startWithPauseRunning()
        type(run.bench.sets[0].id, 'reps', '8')
        void store().removeExercise(run.bench.exercise.id)
        type(run.fly.sets[1].id, 'reps', '9')
        store().flushPending()
        run.timer.pass()
        await expectFlyNamedUntilSaved(run)
      })
    })

    describe('an exercise removed while an add or swap is unfinished stays gone', () => {
      const CURL: ExerciseRef = { source: 'db', exerciseId: 'curl' }
      const shown = () =>
        store().exercises.map(({ exercise }) => [exercise.exerciseRef.exerciseId, exercise.orderIndex])

      /** The next read of the workout sees the disk as it is now, but returns only when released. */
      function holdSnapshot() {
        let release = () => {}
        const opened = new Promise<void>((resolve) => (release = resolve))
        const load = vi.spyOn(workouts, 'loadSession').mockImplementationOnce(async (id) => {
          const snapshot = await realLoadSession(id)
          await opened
          return snapshot
        })
        gates.push({ pass: release, fail: release })
        return { release, taken: () => until(() => expect(load).toHaveBeenCalledTimes(1)) }
      }

      async function expectShownUntilReopened(expected: [string, number][]) {
        await until(() =>
          expect(store().saveIssue).toMatchObject({
            status: 'failed',
            edit: { label: 'Exercise removal', exerciseRef: { source: 'db', exerciseId: 'bench' } },
          }),
        )
        expect(shown()).toEqual(expected)
        expect(await store().retrySave()).toBe(true)
        expect(store().saveIssue).toBeNull()
        expect(shown()).toEqual(expected)
        await coldReopen()
        expect(shown()).toEqual(expected)
      }

      it.each([
        ['at the end', () => ({ kind: 'end' }) as const, [['fly', 0], ['curl', 1]]],
        [
          'right after the removed one',
          (id: string) => ({ kind: 'after', workoutExerciseId: id }) as const,
          [['curl', 0], ['fly', 1]],
        ],
      ] as const)('when the removal is rejected after an add %s', async (_, position, expected) => {
        const [bench] = await startPush()
        const insert = vi.spyOn(workoutExercises, 'insert')
        const write = hold(insert, realInsert)
        vi.spyOn(workoutExercises, 'remove').mockRejectedValueOnce(quota())
        const added = store().addExercises([CURL], position(bench.exercise.id))
        await until(() => expect(insert).toHaveBeenCalledTimes(1))
        void store().removeExercise(bench.exercise.id)
        write.pass()
        expect(await added).toBe(true)
        await expectShownUntilReopened(expected.map(([id, index]) => [id, index]))
      })

      it('when the removal is rejected after another exercise was swapped', async () => {
        const [bench, fly] = await startPush()
        const swap = vi.spyOn(workoutExercises, 'swap')
        const write = hold(swap, realSwap)
        vi.spyOn(workoutExercises, 'remove').mockRejectedValueOnce(quota())
        const swapped = store().swap(fly.exercise.id, CURL, 'keep')
        await until(() => expect(swap).toHaveBeenCalledTimes(1))
        void store().removeExercise(bench.exercise.id)
        write.pass()
        expect(await swapped).toBe(true)
        await expectShownUntilReopened([['curl', 0]])
      })

      it('when the removal is saved after the add has read the workout', async () => {
        const [bench] = await startPush()
        const snapshot = holdSnapshot()
        const added = store().addExercises([CURL], { kind: 'end' })
        await snapshot.taken()
        await ticks()
        await store().removeExercise(bench.exercise.id)
        expect((await db.workoutExercises.get(bench.exercise.id))?.deletedAt).toBeTypeOf('number')
        snapshot.release()
        expect(await added).toBe(true)

        expect(store().saveIssue).toBeNull()
        expect(shown()).toEqual([['fly', 0], ['curl', 1]])
        await coldReopen()
        expect(shown()).toEqual([['fly', 0], ['curl', 1]])
      })

      it.each(['discard', 'finish'] as const)(
        'and so does the whole workout after a %s while the add is still reading it',
        async (end) => {
          await startPush()
          const snapshot = holdSnapshot()
          const added = store().addExercises([CURL], { kind: 'end' })
          await snapshot.taken()
          await ticks()
          await store()[end]()
          snapshot.release()
          await added

          expect(store().workout).toBeNull()
          expect(store().exercises).toEqual([])
        },
      )
    })

    describe('a set edited while its exercise is being swapped', () => {
      const CURL: ExerciseRef = { source: 'db', exerciseId: 'curl' }

      /**
       * Two unchecked sets of 8 reps, saved, and a swap to curl held before it is
       * written, or with `stored` after it is on disk but not yet on screen.
       */
      async function startSwap(
        mode: 'keep' | 'reset',
        { unilateral = false, stored = false } = {},
      ) {
        const seeded = await seedProgram([exercise('bench', { workingSets: 2 }), exercise('fly')])
        await store().start(seeded.programId, seeded.pushId)
        const { id } = store().exercises[0].exercise
        if (unilateral) store().setUnilateral(id, true)
        for (const row of store().exercises[0].sets) {
          type(row.id, 'reps', '8', unilateral ? 'L' : undefined)
          if (unilateral) type(row.id, 'reps', '8', 'R')
        }
        await store().flushNotes()
        const [bench] = store().exercises
        const swap = vi.spyOn(workoutExercises, 'swap')
        const write = hold(swap, realSwap, stored)
        const swapped = store().swap(id, CURL, mode)
        await until(() => expect(swap).toHaveBeenCalledTimes(1))
        return { id, bench, write, swapped }
      }

      const view = () => {
        const [{ exercise: row, sets: working, warmups }] = store().exercises
        return { name: row.exerciseRef.exerciseId, sets: logged(working), warmups: logged(warmups) }
      }
      const reps = () => store().exercises[0].sets.map((row) => row.reps)

      async function expectSameAfterReopening() {
        const before = view()
        await coldReopen()
        expect(view()).toEqual(before)
      }

      it('keeps the edit on screen and through Retry after Keep targets', async () => {
        const { bench, write, swapped } = await startSwap('keep')
        type(bench.sets[0].id, 'reps', '9')
        vi.spyOn(sets, 'patchMany').mockRejectedValueOnce(quota())
        write.pass()
        expect(await swapped).toBe(true)

        await until(failedEdit('Set 1'))
        expect(view().name).toBe('curl')
        expect(reps()).toEqual([9, 8])
        expect(await store().retrySave()).toBe(true)
        expect(view().name).toBe('curl')
        expect(reps()).toEqual([9, 8])
        await expectSameAfterReopening()
      })

      it.each([
        ['normal sets', false],
        ['L/R sets', true],
      ])('keeps every working set and takes the new warm-ups after Reset targets: %s', async (_, unilateral) => {
        const { bench, write, swapped } = await startSwap('reset', { unilateral })
        type(bench.sets[0].id, 'reps', '9', unilateral ? 'L' : undefined)
        const onScreen = logged(store().exercises[0].sets)
        vi.spyOn(sets, 'patchMany').mockRejectedValueOnce(quota())
        write.pass()
        expect(await swapped).toBe(true)

        await until(failedEdit('Set 1'))
        const failed = view()
        expect(failed.name).toBe('curl')
        expect(failed.sets).toEqual(onScreen)
        expect(isLR(store().exercises[0].sets)).toEqual([unilateral, unilateral])
        if (!unilateral) expect(reps()).toEqual([9, 8])
        const old = bench.warmups.map((row) => row.id)
        expect(failed.warmups).toHaveLength(2)
        expect(failed.warmups.filter((row) => old.includes(row.id))).toEqual([])
        expect(await store().retrySave()).toBe(true)
        expect(view()).toEqual(failed)
        await expectSameAfterReopening()
      })

      it('keeps an edit a background flush saved before the reset was written', async () => {
        const seeded = await seedProgram([exercise('bench', { workingSets: 2 }), exercise('fly')])
        await store().start(seeded.programId, seeded.pushId)
        const [bench] = store().exercises
        for (const row of bench.sets) type(row.id, 'reps', '8')
        await store().flushNotes()
        const previousSets = vi.spyOn(workouts, 'previousSets')
        const read = hold(previousSets, realPreviousSets)
        const swapped = store().swap(bench.exercise.id, CURL, 'reset')
        await until(() => expect(previousSets).toHaveBeenCalledTimes(1))
        type(bench.sets[0].id, 'reps', '9')
        store().flushPending()
        await until(async () => expect((await onDisk(0)).map((row) => row.reps)).toEqual([9, 8]))
        read.pass()
        expect(await swapped).toBe(true)
        await store().flushNotes()

        expect(store().saveIssue).toBeNull()
        expect(view().name).toBe('curl')
        expect(reps()).toEqual([9, 8])
        await expectSameAfterReopening()
      })

      it('keeps the check of a set edited and checked during a reset', async () => {
        const { bench, write, swapped } = await startSwap('reset')
        type(bench.sets[0].id, 'reps', '9')
        store().toggleComplete(bench.sets[0].id, 'kg')
        const { completedAt } = store().exercises[0].sets[0]
        expect(completedAt).toBeTypeOf('number')
        write.pass()
        expect(await swapped).toBe(true)
        await store().flushNotes()

        expect(store().saveIssue).toBeNull()
        expect(reps()).toEqual([9, 8])
        expect(store().exercises[0].sets.map((row) => row.completedAt)).toEqual([completedAt, undefined])
        await expectSameAfterReopening()
      })

      it('keeps a check a background flush writes onto the rows just reset', async () => {
        const { bench, write, swapped } = await startSwap('reset', { stored: true })
        await until(async () => expect((await onDisk(0)).map((row) => row.reps)).toEqual([0, 0]))
        store().toggleComplete(bench.sets[0].id, 'kg')
        store().flushPending()
        await until(async () => expect((await onDisk(0))[0].completedAt).toBeTypeOf('number'))
        write.pass()
        expect(await swapped).toBe(true)
        await store().flushNotes()

        expect(store().saveIssue).toBeNull()
        expect(reps()).toEqual([8, 8])
        expect(store().exercises[0].sets[0].completedAt).toBeTypeOf('number')
        await expectSameAfterReopening()
      })

      it('a reset with no edit meanwhile still resets every set', async () => {
        const { bench, write, swapped } = await startSwap('reset')
        write.pass()
        expect(await swapped).toBe(true)

        expect(view().name).toBe('curl')
        expect(store().exercises[0].sets.map((row) => row.id)).toEqual(bench.sets.map((row) => row.id))
        expect(reps()).toEqual([0, 0])
        await expectSameAfterReopening()
      })

      it('Add set, L/R and the warm-up count tapped during a reset apply to the reset exercise', async () => {
        const { id, write, swapped } = await startSwap('reset')
        const added = store().addSet(id)
        store().setUnilateral(id, true)
        const counted = store().setWarmupCount(id, 1, 'kg')
        write.pass()
        expect(await swapped).toBe(true)
        await Promise.all([added, counted])
        await until(() => expect(isLR(store().exercises[0].sets)).toEqual([true, true, true]))
        await store().flushNotes()

        expect(store().saveIssue).toBeNull()
        expect(reps()).toEqual([0, 0, 0])
        expect(view().warmups).toHaveLength(1)
        await expectSameAfterReopening()
      })

      it('a second swap of the exercise is refused while a reset is unfinished', async () => {
        const { id, write, swapped } = await startSwap('reset')
        const second = store().swap(id, { source: 'db', exerciseId: 'db-press' }, 'keep')
        write.pass()
        expect(await second).toBe(false)
        expect(await swapped).toBe(true)
        expect(view().name).toBe('curl')
        await expectSameAfterReopening()
      })
    })

    describe('edits made while a warm-up count change is unfinished', () => {
      const memory = () => store().exercises[0].warmups
      const storedWarmups = async () =>
        (await workouts.loadSession(store().workout!.id))!.exercises[0].warmups

      it('the ones made after it failed part way survive Retry', async () => {
        const [bench] = await startPush()
        vi.spyOn(sets, 'addWarmup')
          .mockImplementationOnce(realAddWarmup)
          .mockRejectedValueOnce(quota())
        void store().setWarmupCount(bench.exercise.id, 5, 'kg')
        await until(failedEdit('Warm-ups'))
        expect(await storedWarmups()).toHaveLength(3)
        type(bench.warmups[0].id, 'reps', '7')

        expect(await store().retrySave()).toBe(true)
        expect(memory().map((row) => row.reps)).toEqual([7, 8, 6, 4, 3])
        await coldReopen()
        expect(memory().map((row) => row.reps)).toEqual([7, 8, 6, 4, 3])
      })

      it('the ones made while it waits behind a failed set survive Retry', async () => {
        const [bench] = await startPush()
        const patchMany = vi.spyOn(sets, 'patchMany')
        const write = hold(patchMany, realPatchMany)
        type(bench.sets[1].id, 'reps', '8')
        await until(() => expect(patchMany).toHaveBeenCalledTimes(1))
        void store().setWarmupCount(bench.exercise.id, 5, 'kg')
        write.fail()
        await until(failedEdit('Set 2'))
        expect(await storedWarmups()).toHaveLength(2)
        type(bench.warmups[0].id, 'reps', '7')

        expect(await store().retrySave()).toBe(true)
        expect(memory().map((row) => row.reps)).toEqual([7, 8, 6, 4, 3])
        await coldReopen()
        expect(memory().map((row) => row.reps)).toEqual([7, 8, 6, 4, 3])
      })

      it('a new set 1 weight ramps the rows still missing too', async () => {
        const [bench] = await startPush()
        vi.spyOn(sets, 'addWarmup')
          .mockImplementationOnce(realAddWarmup)
          .mockRejectedValueOnce(quota())
        void store().setWarmupCount(bench.exercise.id, 5, 'kg')
        await until(failedEdit('Warm-ups'))
        type(bench.sets[0].id, 'weight', '80')

        expect(await store().retrySave()).toBe(true)
        expect(memory().map((row) => row.weight)).toEqual([32.5, 40, 50, 60, 67.5])
        await coldReopen()
        expect(memory().map((row) => row.weight)).toEqual([32.5, 40, 50, 60, 67.5])
      })

      it('a new set 1 weight entered while a row is being stored ramps that row too', async () => {
        const [bench] = await startPush()
        const addWarmup = vi.spyOn(sets, 'addWarmup')
        const write = hold(addWarmup, realAddWarmup)
        const counted = store().setWarmupCount(bench.exercise.id, 5, 'kg')
        await until(() => expect(addWarmup).toHaveBeenCalledTimes(1))
        type(bench.sets[0].id, 'weight', '80')
        write.pass()
        await counted
        await store().flushNotes()

        expect(memory().map((row) => row.weight)).toEqual([32.5, 40, 50, 60, 67.5])
        await coldReopen()
        expect(memory().map((row) => row.weight)).toEqual([32.5, 40, 50, 60, 67.5])
      })

      it('a second count change ends on its own count once the first is stored', async () => {
        const [bench] = await startPush()
        const addWarmup = vi.spyOn(sets, 'addWarmup')
        const write = hold(addWarmup, realAddWarmup)
        void store().setWarmupCount(bench.exercise.id, 5, 'kg')
        await until(() => expect(addWarmup).toHaveBeenCalledTimes(1))
        const second = store().setWarmupCount(bench.exercise.id, 1, 'kg')
        write.pass()
        await second
        await store().flushNotes()

        expect(memory().map((row) => row.reps)).toEqual([5])
        await coldReopen()
        expect(memory().map((row) => row.reps)).toEqual([5])
      })
    })
  })

  describe('finish and discard', () => {
    it('a note typed while Finish waits for a slow write, and then rejected, keeps the workout in progress', async () => {
      const [bench] = await startPush()
      const workoutId = store().workout!.id
      const patchMany = vi.spyOn(sets, 'patchMany')
      const write = hold(patchMany, realPatchMany)
      type(bench.sets[0].id, 'reps', '8')
      store().toggleComplete(bench.sets[0].id, 'kg')
      await until(() => expect(patchMany).toHaveBeenCalledTimes(1))

      const outcome = store()
        .finish()
        .then(
          () => 'finished',
          () => 'refused',
        )
      await ticks()
      expect((await db.workouts.get(workoutId))?.status).toBe('in_progress')
      vi.spyOn(workouts, 'setNotes').mockRejectedValueOnce(quota())
      store().setWorkoutNote('late')
      write.pass()

      expect(await outcome).toBe('refused')
      expect((await db.workouts.get(workoutId))?.status).toBe('in_progress')
      expect(store().saveIssue).toMatchObject({ status: 'failed', edit: { label: 'Workout note' } })

      expect(await store().retrySave()).toBe(true)
      await store().finish()
      const reopened = await workouts.loadSession(workoutId)
      expect(reopened?.workout).toMatchObject({ status: 'finished', notes: 'late' })
      expect(reopened?.exercises[0].sets.map((row) => row.reps)).toEqual([8])
    })

    it('discard works with a failed edit outstanding and nothing from it is written later', async () => {
      const [bench] = await startPush()
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const workoutId = store().workout!.id
      const [first, second] = bench.sets
      const patchMany = vi.spyOn(sets, 'patchMany').mockRejectedValueOnce(quota())
      type(first.id, 'reps', '8')
      await until(failedEdit('Set 1'))
      type(second.id, 'reps', '9')
      store().setWorkoutNote('never mind')
      patchMany.mockClear()

      await store().discard()
      expect(store().workout).toBeNull()
      expect(store().saveIssue).toBeNull()
      expect(journalled()).toBeUndefined()
      vi.advanceTimersByTime(1000)
      store().flushPending()
      await ticks()
      const stored = await db.workouts.get(workoutId)
      expect(stored?.status).toBe('discarded')
      expect(stored?.notes).toBeUndefined()
      expect((await db.sets.get(first.id))?.reps).toBe(0)
      expect((await db.sets.get(second.id))?.reps).toBe(0)
      expect(patchMany).not.toHaveBeenCalled()
    })

    describe('hiding the tab during a discard', () => {
      /** A failed set and a note in the debounce, with the discard write parked and the tab hidden. */
      async function hideDuringDiscard() {
        const [bench] = await startPush()
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const workoutId = store().workout!.id
        const setId = bench.sets[0].id
        vi.spyOn(sets, 'patchMany').mockRejectedValueOnce(quota())
        type(setId, 'reps', '8')
        await until(failedEdit('Set 1'))
        store().setWorkoutNote('abandoned')
        const discardWrite = vi.spyOn(workouts, 'discard')
        const gate = hold(discardWrite, realDiscard)
        const outcome = store()
          .discard()
          .then(
            () => 'discarded',
            () => 'refused',
          )
        await until(() => expect(discardWrite).toHaveBeenCalledTimes(1))
        window.dispatchEvent(new Event('pagehide'))
        await ticks()
        return { workoutId, setId, gate, outcome }
      }

      it('writes none of the abandoned edits', async () => {
        const { workoutId, setId, gate, outcome } = await hideDuringDiscard()
        gate.pass()
        expect(await outcome).toBe('discarded')
        await ticks()
        const stored = await db.workouts.get(workoutId)
        expect(stored?.status).toBe('discarded')
        expect(stored?.notes).toBeUndefined()
        expect((await db.sets.get(setId))?.reps).toBe(0)
      })

      it('keeps the alert, the edit and the note for Retry when the discard fails', async () => {
        const { workoutId, setId, gate, outcome } = await hideDuringDiscard()
        gate.fail()
        expect(await outcome).toBe('refused')
        failedEdit('Set 1')()
        expect(store().exercises[0].sets[0].reps).toBe(8)
        expect(store().workout?.notes).toBe('abandoned')
        expect(journalled()).toBe('abandoned')

        expect(await store().retrySave()).toBe(true)
        expect((await db.sets.get(setId))?.reps).toBe(8)
        expect(await db.workouts.get(workoutId)).toMatchObject({
          status: 'in_progress',
          notes: 'abandoned',
        })
      })
    })

    describe('one finish at a time, which may fail (LG-075)', () => {
      const program = async (id: string) => (await programs.get(id))!

      /** Push in progress with its first set logged, checked and saved. */
      async function startLogged(targetCycleCount?: number) {
        const { draft, programId, pushId } = await seedProgram()
        if (targetCycleCount) {
          await programs.saveTree({ ...draft, isNew: false, targetCycleCount })
          for (const day of draft.days.slice(1)) await programs.completeDay(programId, day.id)
        }
        await store().start(programId, pushId)
        const [bench] = store().exercises
        type(bench.sets[0].id, 'reps', '8')
        store().toggleComplete(bench.sets[0].id, 'kg')
        await store().flushNotes()
        return { programId, pushId, workoutId: store().workout!.id }
      }

      /** Holds the finish transaction. `fail` lets it run and rejects its program write. */
      function holdFinish() {
        const { release, requested } = holdTransaction(FINISH_SCOPE)
        const fail = () => {
          vi.spyOn(db.programs, 'update').mockRejectedValueOnce(quota())
          release()
        }
        gates.push({ pass: release, fail: release })
        return { pass: release, fail, requested }
      }

      /** Finish tapped, with its commit parked. */
      async function parkFinish() {
        const gate = holdFinish()
        const outcome = store()
          .finish()
          .catch((error: Error) => error.message)
        await until(() => expect(gate.requested()).toBe(1))
        return { gate, outcome }
      }

      it('a failed program write keeps the workout open, and it can be finished after a reopen', async () => {
        const { programId, pushId, workoutId } = await startLogged()
        const { workout, exercises } = store()
        const restEndsAt = useRestTimerStore.getState().endsAt
        expect(restEndsAt).toBeTypeOf('number')

        vi.spyOn(db.programs, 'update').mockRejectedValueOnce(quota())
        await expect(store().finish()).rejects.toThrow('QuotaExceededError')
        expect(await db.workouts.get(workoutId)).toMatchObject({ status: 'in_progress' })
        expect(store().finishIssue).toBe('failed')
        expect(store()).toMatchObject({ workout, exercises })
        expect(useRestTimerStore.getState().endsAt).toBe(restEndsAt)

        await coldReopen()
        expect(store().workout?.id).toBe(workoutId)
        expect(store().finishIssue).toBeNull()
        expect(store().exercises[0].sets.map((row) => row.completedAt != null)).toEqual([true, false, false])
        await store().finish()
        expect((await db.workouts.toArray()).map((row) => row.status)).toEqual(['finished'])
        expect((await program(programId)).completedDayIds).toEqual([pushId])
      })

      it('every tap on Finish shares one commit and its result', async () => {
        const { programId } = await startLogged(1)
        const gate = holdFinish()
        const taps = [store().finish(), store().finish()]
        await until(() => expect(gate.requested()).toBeGreaterThan(0))
        taps.push(store().finish())
        await ticks()
        gate.pass()

        expect(await Promise.all(taps)).toEqual(Array(3).fill({ targetReached: true, programChanges: [] }))
        expect(gate.requested()).toBe(1)
        expect(await program(programId)).toMatchObject({ completedDayIds: [], currentCycleIndex: 1 })
      })

      it('a discard waits for the finish that is committing and leaves it finished', async () => {
        const { programId, pushId, workoutId } = await startLogged()
        const { gate, outcome } = await parkFinish()
        const discarded = store().discard()
        await ticks()
        expect((await db.workouts.get(workoutId))?.status).toBe('in_progress')

        gate.pass()
        await discarded
        expect(await outcome).toEqual({ targetReached: false, programChanges: [] })
        expect((await db.workouts.get(workoutId))?.status).toBe('finished')
        expect((await program(programId)).completedDayIds).toEqual([pushId])
        expect(store().workout).toBeNull()
      })

      it('a discard that waited for a finish that fails discards the workout', async () => {
        const { programId, workoutId } = await startLogged()
        const { gate, outcome } = await parkFinish()
        const discarded = store().discard()
        await ticks()
        expect((await db.workouts.get(workoutId))?.status).toBe('in_progress')

        gate.fail()
        await discarded
        expect(await outcome).toBe('QuotaExceededError')
        expect((await db.workouts.get(workoutId))?.status).toBe('discarded')
        expect((await program(programId)).completedDayIds ?? []).toEqual([])
        expect(store()).toMatchObject({ workout: null, finishIssue: null })
      })

      // Pause and resume each need the other clock state to have an effect.
      it.each(['running', 'paused'] as const)(
        'no edit is accepted while the finish commits; after it fails, edits are saved by the next one (clock %s)',
        async (clock) => {
          const { workoutId } = await startLogged()
          const [bench, fly] = store().exercises
          const [first, second] = bench.sets
          type(second.id, 'reps', '7')
          if (clock === 'paused') store().pause()
          await store().flushNotes()

          const { gate, outcome } = await parkFinish()
          const onScreen = () => JSON.stringify([store().workout, store().exercises])
          const stored = () => Promise.all(db.tables.map((table) => table.toArray()))
          const diskBefore = await stored()
          const screenBefore = onScreen()
          const CURL: ExerciseRef = { source: 'db', exerciseId: 'curl' }
          const edits: Record<string, () => unknown> = {
            pause: () => store().pause(),
            resume: () => store().resume(),
            setWorkoutNote: () => store().setWorkoutNote('dropped'),
            setExerciseNote: () => store().setExerciseNote(bench.exercise.id, 'dropped'),
            setRir: () => store().setRir(first.id, 3, false),
            padKey: () => type(first.id, 'reps', '5'),
            toggleWarmup: () => store().toggleWarmup(bench.warmups[0].id, 'kg'),
            setWarmupCount: () => store().setWarmupCount(bench.exercise.id, 4, 'kg'),
            toggleComplete: () => store().toggleComplete(second.id, 'kg'),
            addSet: () => store().addSet(bench.exercise.id),
            setUnilateral: () => store().setUnilateral(bench.exercise.id, true),
            removeSet: () => store().removeSet(bench.sets[2].id),
            swap: () => store().swap(fly.exercise.id, CURL, 'keep'),
            addExercises: () => store().addExercises([CURL], { kind: 'end' }),
            removeExercise: () => store().removeExercise(fly.exercise.id),
          }
          const accepted: string[] = []
          for (const [name, edit] of Object.entries(edits)) {
            const before = onScreen()
            let answer: unknown
            void Promise.resolve(edit()).then((value) => (answer = value))
            await ticks()
            if (onScreen() !== before) accepted.push(name)
            if (name === 'swap' || name === 'addExercises') expect.soft(answer, name).toBe(false)
          }
          expect(accepted).toEqual([])
          expect(await stored()).toEqual(diskBefore)

          gate.fail()
          expect(await outcome).toBe('QuotaExceededError')
          expect(store().finishIssue).toBe('failed')
          // Nor was one queued for later.
          await store().flushNotes()
          expect(onScreen()).toBe(screenBefore)
          expect(await stored()).toEqual(diskBefore)

          type(second.id, 'reps', '9')
          store().toggleComplete(second.id, 'kg')
          store().setWorkoutNote('kept')
          await store().finish()
          const finished = await workouts.loadSession(workoutId)
          expect(finished?.workout).toMatchObject({ status: 'finished', notes: 'kept' })
          expect(finished?.exercises[0].sets.map((row) => row.reps)).toEqual([8, 9])
          expect(store().finishIssue).toBeNull()
        },
      )
    })
  })

  describe('an L/R change is all or nothing', () => {
    const ALL_OFF = [false, false, false]
    const ALL_ON = [true, true, true]

    it('with an older edit queued ahead of it and two rejected attempts, then converts every row at once', async () => {
      const [bench] = await startPush()
      let refuse = true
      const patchMany = vi.spyOn(sets, 'patchMany').mockImplementation(async (entries) => {
        if (refuse && entries.some(([, fields]) => fields.unilateral)) throw quota()
        await realPatchMany(entries)
      })
      type(bench.sets[1].id, 'reps', '8')
      await until(() => expect(patchMany).toHaveBeenCalledTimes(1))
      store().setUnilateral(bench.exercise.id, true)
      store().flushPending()
      await until(() => expect(store().saveIssue?.status).toBe('failed'))
      expect(isLR(await onDisk(0))).toEqual(ALL_OFF)

      expect(await store().retrySave()).toBe(false)
      expect(isLR(await onDisk(0))).toEqual(ALL_OFF)
      expect(isLR(store().exercises[0].sets)).toEqual(ALL_ON)

      refuse = false
      expect(await store().retrySave()).toBe(true)
      expect(isLR(await onDisk(0))).toEqual(ALL_ON)
      expect((await onDisk(0))[1].unilateral).toMatchObject({ leftReps: 8, rightReps: 8 })
      await expectDiskMatchesMemory(0)
    })

    it('when a flush with a later edit overlaps the L/R write and that write fails', async () => {
      const [bench] = await startPush()
      const patchMany = vi.spyOn(sets, 'patchMany')
      const toggle = hold(patchMany, realPatchMany)
      const flush = hold(patchMany, realPatchMany)
      store().setUnilateral(bench.exercise.id, true)
      await until(() => expect(patchMany).toHaveBeenCalledTimes(1))
      type(bench.sets[0].id, 'reps', '9', 'L')
      store().flushPending()
      toggle.fail()
      await ticks()
      expect(isLR(await onDisk(0))).toEqual(ALL_OFF)

      flush.pass()
      await until(async () => expect((await onDisk(0))[0].unilateral).toMatchObject({ leftReps: 9 }))
      expect(isLR(await onDisk(0))).toEqual(ALL_ON)
      await store().flushNotes()
      expect(store().saveIssue).toBeNull()
      await expectDiskMatchesMemory(0)
    })

    it.each([
      ['', false],
      [' with the tab hidden before, during and after the tap', true],
    ])('after a failed Add set, L/R saves the new set first%s', async (_, hide) => {
      const [bench] = await startPush()
      const hideTab = () => {
        if (hide) store().flushPending()
      }
      const add = vi.spyOn(sets, 'add').mockRejectedValueOnce(quota()).mockRejectedValueOnce(quota())
      void store().addSet(bench.exercise.id)
      await until(failedEdit('New set'))

      // The add fails again: the tap is dropped and every row keeps its mode.
      hideTab()
      store().setUnilateral(bench.exercise.id, true)
      hideTab()
      await until(() => expect(add).toHaveBeenCalledTimes(2))
      await until(failedEdit('New set'))
      await ticks()
      hideTab()
      await ticks()
      expect(isLR(store().exercises[0].sets)).toEqual(ALL_OFF)
      expect(isLR(await onDisk(0))).toEqual(ALL_OFF)

      hideTab()
      store().setUnilateral(bench.exercise.id, true)
      hideTab()
      await until(() => expect(isLR(store().exercises[0].sets)).toEqual([...ALL_ON, true]))
      hideTab()
      await store().flushNotes()
      expect(store().saveIssue).toBeNull()
      await expectDiskMatchesMemory(0)
      await coldReopen()
      expect(isLR(store().exercises[0].sets)).toEqual([...ALL_ON, true])
    })

    it('L/R tapped while an Add set is still being written also converts the new set', async () => {
      const [bench] = await startPush()
      const add = vi.spyOn(sets, 'add')
      const write = hold(add, realAdd)
      void store().addSet(bench.exercise.id)
      await until(() => expect(add).toHaveBeenCalledTimes(1))
      store().setUnilateral(bench.exercise.id, true)
      write.pass()

      await until(() => expect(isLR(store().exercises[0].sets)).toEqual([...ALL_ON, true]))
      await store().flushNotes()
      await expectDiskMatchesMemory(0)
    })

    describe('with the first of two sets removed just before', () => {
      /** Removes set 1 of the second exercise, turns on L/R and hides the tab. */
      async function removeThenConvert(removal: 'running' | 'rejected', flush: 'saved' | 'rejected') {
        const [, fly] = await startPush()
        const patchMany = vi.spyOn(sets, 'patchMany')
        if (removal === 'running') hold(patchMany, realPatchMany)
        else patchMany.mockRejectedValueOnce(quota())
        store().removeSet(fly.sets[0].id)
        await until(() => expect(patchMany).toHaveBeenCalledTimes(1))
        if (removal === 'rejected') await until(failedEdit('Set removal'))

        if (flush === 'rejected') patchMany.mockRejectedValueOnce(quota())
        store().setUnilateral(fly.exercise.id, true)
        store().flushPending()
        expect(patchMany).toHaveBeenCalledTimes(2)
        await ticks()
        return fly.sets.map((row) => row.id)
      }

      it.each(['running', 'rejected'] as const)(
        'a %s removal reaches disk together with the flushed change',
        async (removal) => {
          const [, second] = await removeThenConvert(removal, 'saved')
          await coldReopen()
          const rows = store().exercises[1].sets
          expect(rows.map((row) => row.id)).toEqual([second])
          expect(isLR(rows)).toEqual([true])
        },
      )

      it.each(['running', 'rejected'] as const)(
        'a %s removal and a rejected flush leave every live set in normal mode',
        async (removal) => {
          const both = await removeThenConvert(removal, 'rejected')
          await coldReopen()
          const rows = store().exercises[1].sets
          expect(rows.map((row) => row.id)).toEqual(both)
          expect(isLR(rows)).toEqual([false, false])
        },
      )

      it('Retry leaves only the second set, in L/R mode', async () => {
        const [, second] = await removeThenConvert('rejected', 'rejected')
        await until(failedEdit('Set removal'))
        expect(await store().retrySave()).toBe(true)
        const rows = await onDisk(1)
        expect(rows.map((row) => row.id)).toEqual([second])
        expect(isLR(rows)).toEqual([true])
        await expectDiskMatchesMemory(1)
      })
    })

    it('a set removed after a failed L/R change and a note is converted with the others, then removed', async () => {
      const [, fly] = await startPush()
      const [first, second] = fly.sets.map((row) => row.id)
      vi.spyOn(sets, 'patchMany').mockRejectedValueOnce(quota())
      store().setUnilateral(fly.exercise.id, true)
      await until(failedEdit('L/R change'))
      store().setWorkoutNote('note')
      await store().flushNotes()
      store().removeSet(first)

      vi.spyOn(workouts, 'setNotes').mockRejectedValueOnce(quota())
      expect(await store().retrySave()).toBe(false)
      const reopened = await onDisk(1)
      expect(reopened.map((row) => row.id)).toEqual([first, second])
      expect(isLR(reopened)).toEqual([true, true])

      expect(await store().retrySave()).toBe(true)
      expect((await db.workouts.get(store().workout!.id))?.notes).toBe('note')
      expect((await onDisk(1)).map((row) => row.id)).toEqual([second])
      await expectDiskMatchesMemory(1)
    })
  })

  it('a rejected add of exercises leaves nothing outstanding, so Finish still works', async () => {
    await startPush()
    const workoutId = store().workout!.id
    vi.spyOn(workoutExercises, 'insert').mockRejectedValueOnce(quota())
    const added = await store().addExercises([{ source: 'db', exerciseId: 'curl' }], { kind: 'end' })
    expect(added).toBe(false)
    expect(store().saveIssue).toBeNull()
    await store().finish()
    expect((await db.workouts.get(workoutId))?.status).toBe('finished')
  })
})
