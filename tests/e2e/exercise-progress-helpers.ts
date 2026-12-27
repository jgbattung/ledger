import type { Locator, Page } from '@playwright/test';

/** One finished bench press workout with one checked working set at RIR 1, `day` days after 1 October 2026. */
export type BenchSession = { day: number; weight: number; reps: number };

/** Writes the sessions as raw rows, the same shapes the repos write. Needs a page of the app. Returns the workout ids. */
export async function seedBenchSessions(page: Page, sessions: BenchSession[]): Promise<string[]> {
  return page.evaluate(async (rows) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('ledger');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const ids: string[] = [];
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['workouts', 'workoutExercises', 'sets'], 'readwrite');
      for (const { day, weight, reps } of rows) {
        const startedAt = new Date(2026, 9, 1 + day, 12).getTime();
        const base = { createdAt: startedAt, updatedAt: startedAt, deletedAt: null };
        const workoutId = crypto.randomUUID();
        const workoutExerciseId = crypto.randomUUID();
        ids.push(workoutId);
        tx.objectStore('workouts').put({
          ...base, id: workoutId, name: 'Push A', status: 'finished', startedAt, finishedAt: startedAt + 3_600_000,
        });
        tx.objectStore('workoutExercises').put({
          ...base, id: workoutExerciseId, workoutId, orderIndex: 0,
          exerciseRef: { source: 'db', exerciseId: 'barbell-bench-press' },
        });
        tx.objectStore('sets').put({
          ...base, id: crypto.randomUUID(), workoutExerciseId, orderIndex: 0, type: 'working',
          weight, reps, rir: 1, rirIsPlus: false, completedAt: startedAt,
        });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return ids;
  }, sessions);
}

/** The plotted dots of a chart. */
export const dots = (plot: Locator) => plot.locator('circle, path.recharts-symbols');
