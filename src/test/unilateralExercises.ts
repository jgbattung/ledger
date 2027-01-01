import { db } from '@/db/ledger'
import { customExercises } from '@/db/repos/customExercises'
import type { ExerciseRef, Set as SetRecord } from '@/db/types'

type Logged = Pick<SetRecord, 'weight' | 'reps' | 'unilateral'>

/** Three Unilateral exercises that differ in their last session, and one Bilateral. */
export const KINDS = ['fresh', 'normal', 'sided', 'bilateral'] as const
export type Kind = (typeof KINDS)[number]

const SIDES = { leftWeight: 20, leftReps: 12, rightWeight: 22, rightReps: 10 }

const LAST_SESSION: Record<Kind, Logged[]> = {
  fresh: [],
  normal: [
    { weight: 20, reps: 8 },
    { weight: 25, reps: 6 },
  ],
  sided: [{ weight: 22, reps: 10, unilateral: SIDES }],
  bilateral: [{ weight: 30, reps: 5 }],
}

const onBothSides = (weight: number, reps: number) => ({
  weight,
  reps,
  rir: 0,
  rirIsPlus: false,
  unilateral: { leftWeight: weight, leftReps: reps, rightWeight: weight, rightReps: reps },
})

/** The working sets each exercise starts a new workout with. */
export const DEFAULT_SETS = {
  fresh: [onBothSides(0, 0)],
  normal: [onBothSides(20, 8), onBothSides(25, 6)],
  sided: [{ weight: 22, reps: 10, rir: 0, rirIsPlus: false, unilateral: SIDES }],
  bilateral: [{ weight: 30, reps: 5, rir: 0, rirIsPlus: false }],
}

/** The values `DEFAULT_SETS` lists, of stored rows. */
export const valuesOf = (rows: SetRecord[]) =>
  rows.map(({ weight, reps, rir, rirIsPlus, unilateral }) => ({ weight, reps, rir, rirIsPlus, unilateral }))

/** Stores a finished one-hour workout with these checked working sets, logged at RIR 2. */
export async function storeFinishedWorkout(
  id: string,
  startedAt: number,
  logged: { exerciseRef: ExerciseRef; sets: Logged[] }[],
): Promise<void> {
  const base = { createdAt: startedAt, updatedAt: startedAt, deletedAt: null }
  const finishedAt = startedAt + 3_600_000
  await db.workouts.put({ ...base, id, name: 'Workout', status: 'finished', startedAt, finishedAt })
  for (const [i, { exerciseRef, sets }] of logged.entries()) {
    const workoutExerciseId = `${id}-${i}`
    await db.workoutExercises.put({ ...base, id: workoutExerciseId, workoutId: id, orderIndex: i, exerciseRef })
    await db.sets.bulkPut(
      sets.map((set, n) => ({
        ...base,
        id: `${workoutExerciseId}-${n}`,
        workoutExerciseId,
        orderIndex: n,
        type: 'working' as const,
        rir: 2,
        rirIsPlus: false,
        completedAt: startedAt,
        ...set,
      })),
    )
  }
}

/** Creates the four custom exercises and their last session, started at `lastSessionAt`. */
export async function seedUnilateralExercises(lastSessionAt: number): Promise<Record<Kind, ExerciseRef>> {
  const refs = {} as Record<Kind, ExerciseRef>
  for (const kind of KINDS) {
    const row = await customExercises.create({
      name: kind,
      primaryMuscles: ['biceps'],
      secondaryMuscles: [],
      unilateral: kind === 'bilateral' ? undefined : true,
    })
    refs[kind] = { source: 'custom', exerciseId: row.id }
  }
  await storeFinishedWorkout(
    'last-session',
    lastSessionAt,
    KINDS.filter((kind) => LAST_SESSION[kind].length > 0).map((kind) => ({
      exerciseRef: refs[kind],
      sets: LAST_SESSION[kind],
    })),
  )
  return refs
}
