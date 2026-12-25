import { db } from '@/db/ledger'

/**
 * Clears every table in the ledger database, including syncState. Intended
 * for `beforeEach` in db test suites so cases are isolated under
 * fake-indexeddb.
 */
export async function resetDb(): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    await Promise.all(db.tables.map((table) => table.clear()))
  })
}

const base = { createdAt: 1, updatedAt: 2, deletedAt: null }
const ref = { source: 'db', exerciseId: 'bench-press' }

/**
 * Rows for every user table except settings, in key order. The photo has no
 * image: fake-indexeddb cannot store a Blob (the offline e2e spec covers that).
 */
export const STORED_ROWS = {
  customExercises: [
    { ...base, id: 'c1', name: 'SSB Squat', primaryMuscles: ['quads'], secondaryMuscles: [] },
    { ...base, id: 'c2', name: 'Old Move', primaryMuscles: ['chest'], secondaryMuscles: [], deletedAt: 3 },
  ],
  exerciseMeta: [{ ...base, ...ref, id: 'm1', isFavorite: true }],
  programs: [{ ...base, id: 'p1', name: 'PPL', isActive: true, isArchived: false, currentDayIndex: 0, currentCycleIndex: 0 }],
  programDays: [{ ...base, id: 'd1', programId: 'p1', orderIndex: 0, name: 'Push' }],
  programExercises: [{ ...base, id: 'pe1', programDayId: 'd1', orderIndex: 0, exerciseRef: ref }],
  workouts: [
    { ...base, id: 'w1', name: 'Push', startedAt: 10, finishedAt: 20, status: 'finished' },
    { ...base, id: 'w2', name: 'Pull', startedAt: 30, status: 'in_progress', pausedAt: null },
  ],
  workoutExercises: [{ ...base, id: 'we1', workoutId: 'w2', orderIndex: 0, exerciseRef: ref }],
  sets: [{ ...base, id: 's1', workoutExerciseId: 'we1', orderIndex: 0, type: 'working', weight: 61.23496995, reps: 8, rir: 0, rirIsPlus: false }],
  bodyMetrics: [{ ...base, id: 'b1', type: 'bodyweight', value: 80.5, measuredAt: 5 }],
  photos: [{ ...base, id: 'ph1', pose: 'front', takenAt: 5 }],
}
