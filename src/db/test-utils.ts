import { vi } from 'vitest'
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

/** The tables of the transactions that the recovery tests hold. */
export const FINISH_SCOPE = [
  'workouts',
  'workoutExercises',
  'sets',
  'programs',
  'programDays',
  'programExercises',
  'settings',
  'syncState',
]
export const SET_WRITE_SCOPE = ['sets', 'settings', 'syncState']

/**
 * Keeps the next Dexie transaction over exactly these tables from starting
 * until `release`, as a busy database would. The repo code then runs for real.
 * To make it fail, reject the table write it makes before releasing it.
 * `requested` counts the transactions asked for over these tables.
 * Undone by `vi.restoreAllMocks`.
 */
export function holdTransaction(scope: string[]) {
  let release = () => {}
  const opened = new Promise<void>((resolve) => (release = resolve))
  let requested = 0
  const start = db.transaction.bind(db) as (...args: unknown[]) => unknown
  const names = (args: unknown[]) =>
    (args.slice(1, -1).flat() as { name: string }[]).map((table) => table.name)
  const wanted = [...scope].sort().join()
  vi.spyOn(db, 'transaction').mockImplementation(((...args: unknown[]) => {
    if (names(args).sort().join() !== wanted) return start(...args)
    requested += 1
    return requested === 1 ? opened.then(() => start(...args)) : start(...args)
  }) as never)
  return { release, requested: () => requested }
}

const base = { createdAt: 1, updatedAt: 2, deletedAt: null }
const ref = { source: 'db', exerciseId: 'bench-press' }

/**
 * Rows for every user table except settings, in key order. The photo has no
 * image, because fake-indexeddb cannot store a Blob in jsdom, so these rows are
 * not a valid backup. `src/test/launchBackups.ts` has valid ones.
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
