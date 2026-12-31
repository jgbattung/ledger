// Captured on edc3697. Preserve these inputs when a later version ships.
export const launch = {
  schemaVersion: 1,
  nativeVersion: 10,
  appName: 'Ledger',
  exportedAt: { finished: 1798547722739, paused: 1798547724754 },
};

const start = 1_790_000_000_000;
const base = { createdAt: start, updatedAt: start, deletedAt: null };
const bench = { source: 'db', exerciseId: 'barbell-bench-press' };
const row = { source: 'custom', exerciseId: 'row' };
const targets = { workingSets: 2, repMin: 6, repMax: 9, rirTarget: 2, restSeconds: 90, notes: 'Slow' };
const program = { programId: 'block', programName: 'Spring', pausedMs: 45000 };
const working = { ...base, orderIndex: 0, type: 'working', reps: 8, rir: 1, rirIsPlus: true };
const day = 86_400_000;
const winter = { createdAt: start - day, updatedAt: start - day, deletedAt: null };
const removedAt = start - day + 3600000;
const removed = { ...winter, updatedAt: removedAt, deletedAt: removedAt };

// Hand-authored, in native key order. Neither input is read to compute these values.
export function expected(paused: boolean) {
  const workouts = ['Push', 'Pull', 'Push', 'Pull'].map((name, i) => {
    const startedAt = start + i * day;
    return {
      ...base, ...program, id: 'w' + i, name, programDayId: i % 2 ? 'b' : 'a',
      cycleIndexAtTime: Math.floor(i / 2), startedAt,
      ...(i === 3 ? { status: 'in_progress', pausedAt: startedAt + 600000, notes: 'Paused note' }
        : { status: 'finished', finishedAt: startedAt + 1800000 }),
    };
  });
  return {
    programs: [
      { ...base, id: 'block', name: 'Spring', isActive: true, isArchived: false,
        currentDayIndex: 1, completedDayIds: ['a'], currentCycleIndex: 1, targetCycleCount: 4 },
      { ...removed, id: 'winter', name: 'Winter', isActive: false, isArchived: false,
        currentDayIndex: 0, completedDayIds: [], currentCycleIndex: 1, targetCycleCount: 4 },
    ],
    programDays: [
      { ...base, name: 'Push', orderIndex: 0, programId: 'block', id: 'a' },
      { ...base, name: 'Pull', orderIndex: 1, programId: 'block', id: 'b' },
      { ...removed, name: 'Foundation', orderIndex: 0, programId: 'winter', id: 'winter-day' },
    ],
    programExercises: [bench, row].map((exerciseRef, i) => ({
      ...base, ...targets, exerciseRef, orderIndex: 0, id: 'p' + i, programDayId: i ? 'b' : 'a',
    })),
    customExercises: [{ ...base, id: 'row', name: 'Launch row', primaryMuscles: ['lats'], secondaryMuscles: [] }],
    exerciseMeta: [{ ...base, id: 'fav', ...bench, isFavorite: true }],
    workouts: [
      ...workouts.slice(0, paused ? 4 : 3),
      { ...winter, id: 'w9', name: 'Foundation', programId: 'winter', programName: 'Winter',
        programDayId: 'winter-day', cycleIndexAtTime: 0, pausedMs: 0, status: 'finished',
        startedAt: start - day, finishedAt: start - day + 1800000 },
    ],
    workoutExercises: [
      ...workouts.slice(0, paused ? 4 : 3).map(({ id }, i) => ({
        ...base, id: 'e' + i, workoutId: id, orderIndex: 0, exerciseRef: i % 2 ? row : bench,
        targetsSnapshot: { ...targets, repMax: 8 },
        ...(i === 1 ? { swappedFrom: bench, notes: 'Neutral grip' } : {}),
      })),
      { ...winter, id: 'e9', workoutId: 'w9', orderIndex: 0, exerciseRef: bench,
        targetsSnapshot: { ...targets, repMax: 8 } },
    ],
    sets: [
      { ...working, id: 's0', workoutExerciseId: 'e0', weight: 50, completedAt: start + 60000 },
      { ...working, id: 's1', workoutExerciseId: 'e1', weight: 20, completedAt: start + day + 60000,
        unilateral: { leftWeight: 20, leftReps: 8, rightWeight: 21, rightReps: 9, leftPartialReps: 1 } },
      { ...working, id: 's2', workoutExerciseId: 'e2', weight: 62.5, partialReps: 2, completedAt: start + 2 * day + 60000 },
      { ...working, id: 's3', workoutExerciseId: 'e2', orderIndex: 1, weight: 99, deletedAt: start + 2 * day + 70000 },
      ...(paused ? [
        { ...working, id: 's4', workoutExerciseId: 'e3', weight: 24, completedAt: start + 3 * day + 60000 },
        { ...working, id: 's5', workoutExerciseId: 'e3', orderIndex: 1, weight: 25 },
      ] : []),
      { ...working, ...winter, id: 's9', workoutExerciseId: 'e9', weight: 40, completedAt: start - day + 60000 },
    ],
    bodyMetrics: [{ ...base, id: 'mass', type: 'bodyweight', value: 72.3, measuredAt: start }],
    photos: [{ ...base, id: 'front', pose: 'front', takenAt: start,
      blob: { $blob: { type: 'image/jpeg', base64: '/9gA//8A/9k=' } },
      thumbnailBlob: { $blob: { type: 'image/png', base64: 'iVBORw0KGgo=' } } }],
    settings: [{ ...base, id: 'settings', defaultRir: 2, defaultRestSeconds: 90, defaultWarmupSetCount: 0,
      unit: 'kg', theme: 'dark', weekStartsOn: 'sun', dashboardWidgets: [{ type: 'recent' }],
      dashboardCustomizedAt: start, backup: {}, sync: { autoSyncEnabled: false, lastPulledAt: { workouts: start } } }],
  };
}
