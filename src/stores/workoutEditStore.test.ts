import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '@/db/test-utils'
import type { ExerciseRef } from '@/db/types'
import { useWorkoutEditStore } from '@/stores/workoutEditStore'
import { resetAndHydrateCustomExercises } from '@/test/customExercises'
import { in2026 } from '@/test/finishedWorkouts'
import {
  DEFAULT_SETS,
  KINDS,
  seedUnilateralExercises,
  storeFinishedWorkout,
  valuesOf,
  type Kind,
} from '@/test/unilateralExercises'

const edit = () => useWorkoutEditStore.getState()

/** A custom exercise set as Unilateral gets L/R default sets here too (LG-094). */
describe('Unilateral exercises in a finished workout being edited', () => {
  let refs: Record<Kind, ExerciseRef>

  beforeEach(async () => {
    await resetDb()
    edit().reset()
    refs = await seedUnilateralExercises(in2026(1, 5))
    await resetAndHydrateCustomExercises()
  })

  const entryOf = (kind: Kind) =>
    edit().draft!.exercises.find(({ exercise }) => exercise.exerciseRef.exerciseId === refs[kind].exerciseId)!
  const setsByKind = () => Object.fromEntries(KINDS.map((kind) => [kind, valuesOf(entryOf(kind).sets)]))

  /** Opens a workout finished after the last session, with one 50 x 5 set per exercise. */
  async function openWorkout(exerciseRefs: ExerciseRef[]) {
    await storeFinishedWorkout(
      'edited',
      in2026(1, 7),
      exerciseRefs.map((exerciseRef) => ({ exerciseRef, sets: [{ weight: 50, reps: 5 }] })),
    )
    expect(await edit().load('edited')).toBe('ready')
  }

  it('adding them starts them in L/R, and a Bilateral one as last logged', async () => {
    await openWorkout([{ source: 'db', exerciseId: 'bench' }])
    await edit().addExercises(KINDS.map((kind) => refs[kind]), { kind: 'end' })
    expect(setsByKind()).toEqual(DEFAULT_SETS)
  })

  it('Add set follows a normal last row, and gives the first default row when none is left', async () => {
    await openWorkout(KINDS.map((kind) => refs[kind]))
    for (const kind of KINDS) {
      edit().addSet(entryOf(kind).exercise.id)
      const rows = entryOf(kind).sets
      expect(rows.map((set) => set.unilateral), kind).toEqual([undefined, undefined])
      for (const set of rows) edit().removeSet(set.id)
      edit().addSet(entryOf(kind).exercise.id)
    }
    const first = Object.fromEntries(KINDS.map((kind) => [kind, [DEFAULT_SETS[kind][0]]]))
    expect(setsByKind()).toEqual(first)
  })
})
