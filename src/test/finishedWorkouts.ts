import { db } from '@/db/ledger'

/** Local time on a day of 2026, at 18:00 unless an hour is given. */
export const in2026 = (month: number, day: number, hour = 18) =>
  new Date(2026, month - 1, day, hour).getTime()

/**
 * Stores one finished one-hour workout with id `w<startedAt>`: for each bundled
 * exercise, that many checked working sets. Set ids are `<exerciseId>-<startedAt>-<n>`.
 */
export async function seedFinishedWorkout(startedAt: number, setsOf: Record<string, number>) {
  const base = { createdAt: startedAt, updatedAt: startedAt, deletedAt: null }
  const workoutId = `w${startedAt}`
  await db.workouts.put({
    ...base,
    id: workoutId,
    name: 'Workout',
    status: 'finished',
    startedAt,
    finishedAt: startedAt + 3_600_000,
  })
  for (const [i, [exerciseId, count]] of Object.entries(setsOf).entries()) {
    const workoutExerciseId = `${exerciseId}-${startedAt}`
    await db.workoutExercises.put({
      ...base,
      id: workoutExerciseId,
      workoutId,
      orderIndex: i,
      exerciseRef: { source: 'db', exerciseId },
    })
    await db.sets.bulkPut(
      Array.from({ length: count }, (_, n) => ({
        ...base,
        id: `${workoutExerciseId}-${n}`,
        workoutExerciseId,
        orderIndex: n,
        type: 'working' as const,
        weight: 20,
        reps: 10,
        rir: 1,
        rirIsPlus: false,
        completedAt: startedAt,
      })),
    )
  }
}
