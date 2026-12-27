import type { Page } from '@playwright/test';

/** Thursday 24 December 2026, 20:00 local. With Monday weeks the current one starts on the 21st. */
export const NOW = new Date(2026, 11, 24, 20);

/**
 * A finished workout at 18:00 local on `day` ("2026-12-14"): checked working sets per bundled
 * exercise, each `weight` kg (20 unless given) x 10.
 */
export type LevelsWorkout = { day: string; sets: Record<string, number>; weight?: number };

/** Writes the workouts as raw rows, the same shapes the repos write. Needs a page of the app. */
export async function seedWorkouts(page: Page, workouts: LevelsWorkout[]) {
  await page.evaluate(async (rows) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('ledger');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['workouts', 'workoutExercises', 'sets'], 'readwrite');
      for (const { day, sets, weight = 20 } of rows) {
        const startedAt = new Date(`${day}T18:00:00`).getTime();
        const base = { createdAt: startedAt, updatedAt: startedAt, deletedAt: null };
        tx.objectStore('workouts').put({
          ...base, id: day, name: 'Workout', status: 'finished', startedAt, finishedAt: startedAt + 3_600_000,
        });
        Object.entries(sets).forEach(([exerciseId, count], i) => {
          const workoutExerciseId = `${day}-${exerciseId}`;
          tx.objectStore('workoutExercises').put({
            ...base, id: workoutExerciseId, workoutId: day, orderIndex: i,
            exerciseRef: { source: 'db', exerciseId },
          });
          for (let n = 0; n < count; n++) {
            tx.objectStore('sets').put({
              ...base, id: `${workoutExerciseId}-${n}`, workoutExerciseId, orderIndex: n, type: 'working',
              weight, reps: 10, rir: 1, rirIsPlus: false, completedAt: startedAt,
            });
          }
        });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, workouts);
}
