import { beforeEach, describe, expect, it } from 'vitest'
import { customExercises, sets, workoutExercises, workouts } from '@/db/repos'
import { resetDb } from '@/db/test-utils'
import type { ExerciseRef } from '@/db/types'
import { in2026 } from '@/test/finishedWorkouts'
import { DEFAULT_SETS, KINDS, seedUnilateralExercises, valuesOf, type Kind } from '@/test/unilateralExercises'
import { COMPLETE, exercise, seedProgram, setAllUnilateral } from '@/workouts/test-fixtures'

/** A custom exercise set as Unilateral starts every new workout in L/R (LG-094). */
describe('Unilateral exercises in a live workout', () => {
  let refs: Record<Kind, ExerciseRef>

  beforeEach(async () => {
    await resetDb()
    refs = await seedUnilateralExercises(in2026(1, 5))
  })

  /** Starts a program day; each exercise has the set count its defaults are listed with. */
  async function startDay(exerciseRefs: ExerciseRef[], setCounts: number[]) {
    const { programId, pushId } = await seedProgram(
      exerciseRefs.map((exerciseRef, i) => ({
        ...exercise('unused', { ...COMPLETE, workingSets: setCounts[i] }),
        exerciseRef,
      })),
    )
    const start = async () => {
      const id = await workouts.startFromProgramDay(programId, pushId)
      return { id, exercises: (await workouts.loadSession(id))!.exercises }
    }
    return { start, ...(await start()) }
  }

  const COUNTS = KINDS.map((kind) => DEFAULT_SETS[kind].length)
  const builtIn = (exerciseId: string): ExerciseRef => ({ source: 'db', exerciseId })

  /** The working sets of each seeded exercise in the workout. */
  async function setsByKind(workoutId: string) {
    const { exercises } = (await workouts.loadSession(workoutId))!
    const rowsOf = (kind: Kind) =>
      exercises.find(({ exercise: row }) => row.exerciseRef.exerciseId === refs[kind].exerciseId)!.sets
    return Object.fromEntries(KINDS.map((kind) => [kind, valuesOf(rowsOf(kind))]))
  }

  it('a program day starts them in L/R, and a Bilateral one as last logged', async () => {
    const { id } = await startDay(KINDS.map((kind) => refs[kind]), COUNTS)
    expect(await setsByKind(id)).toEqual(DEFAULT_SETS)
  })

  it('adding them to a workout in progress starts them in L/R, and a Bilateral one as last logged', async () => {
    const { id } = await startDay([builtIn('bench')], [1])
    await workoutExercises.insert(id, KINDS.map((kind) => refs[kind]), { kind: 'end' })
    expect(await setsByKind(id)).toEqual(DEFAULT_SETS)
  })

  it('swapping them in with Reset starts them in L/R, and a Bilateral one as last logged', async () => {
    const { id, exercises } = await startDay(KINDS.map((kind) => builtIn(`planned-${kind}`)), COUNTS)
    for (const [i, kind] of KINDS.entries()) {
      await workoutExercises.swap(exercises[i].exercise.id, refs[kind], 'reset')
    }
    expect(await setsByKind(id)).toEqual(DEFAULT_SETS)
  })

  it('swapping one in with Keep leaves the sets as they are, until a Reset', async () => {
    const { exercises } = await startDay([builtIn('bench')], [2])
    const [{ exercise: row, sets: planned }] = exercises
    await sets.patch(planned[0].id, { weight: 80, reps: 5 })

    const kept = await workoutExercises.swap(row.id, refs.normal, 'keep')
    expect(valuesOf(kept.sets)).toEqual([
      { weight: 80, reps: 5, rir: 0, rirIsPlus: false },
      { weight: 0, reps: 0, rir: 0, rirIsPlus: false },
    ])

    const reset = await workoutExercises.swap(row.id, refs.normal, 'reset')
    expect(valuesOf(reset.sets)).toEqual(DEFAULT_SETS.normal)
  })

  it('one deleted from the library still starts in L/R from a program that uses it', async () => {
    await customExercises.softDelete(refs.normal.exerciseId)
    const { exercises } = await startDay([refs.normal], [2])
    expect(valuesOf(exercises[0].sets)).toEqual(DEFAULT_SETS.normal)
  })

  it('warm-ups stay single-line next to the L/R working sets', async () => {
    const { exercises } = await startDay([refs.normal], [2])
    expect(valuesOf(exercises[0].sets)).toEqual(DEFAULT_SETS.normal)
    expect(valuesOf(exercises[0].warmups)).toEqual([
      { weight: 10, reps: 8, rir: 0, rirIsPlus: false },
      { weight: 15, reps: 5, rir: 0, rirIsPlus: false },
    ])
  })

  it('L/R turned off lasts for added sets, and the next workout starts in L/R again', async () => {
    const first = await startDay([refs.normal], [2])
    const { exercise: row, sets: rows } = first.exercises[0]
    await setAllUnilateral(row.id, false)
    expect((await sets.add(row.id)).unilateral).toBeUndefined()
    await sets.patch(rows[0].id, { weight: 40, reps: 10 })
    await sets.setCompleted(rows[0].id, true)
    await workouts.finish(first.id)

    const next = await first.start()
    const sides = { leftWeight: 40, leftReps: 10, rightWeight: 40, rightReps: 10 }
    expect(next.exercises[0].sets.map((set) => set.unilateral)).toEqual([sides, sides])
  })

  it('Add set after every working set was removed gives the first default row', async () => {
    const { id, exercises } = await startDay(KINDS.map((kind) => refs[kind]), COUNTS)
    for (const { exercise: row, sets: rows } of exercises) {
      for (const set of rows) await sets.softDelete(set.id)
      await sets.add(row.id)
    }
    const first = Object.fromEntries(KINDS.map((kind) => [kind, [DEFAULT_SETS[kind][0]]]))
    expect(await setsByKind(id)).toEqual(first)
  })
})
