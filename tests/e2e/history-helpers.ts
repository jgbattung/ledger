import { expect, type Page } from '@playwright/test';

export type HistoryWorkout = {
  id: string;
  name: string;
  startedAt: number;
  exerciseId: string;
  program?: { id: string; name: string };
};

/** Writes finished one-hour workouts, one checked 60 kg x 10 set each, straight into IndexedDB. */
export async function seedHistory(page: Page, workouts: HistoryWorkout[]) {
  await page.evaluate(async (rows) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('ledger');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const base = { createdAt: 1, updatedAt: 1, deletedAt: null };
      const tx = db.transaction(['workouts', 'workoutExercises', 'sets'], 'readwrite');
      for (const { id, name, startedAt, exerciseId, program } of rows) {
        tx.objectStore('workouts').put({
          ...base,
          id,
          name,
          startedAt,
          finishedAt: startedAt + 3_600_000,
          status: 'finished',
          ...(program ? { programId: program.id, programName: program.name } : {}),
        });
        tx.objectStore('workoutExercises').put({
          ...base,
          id: `${id}-e`,
          workoutId: id,
          orderIndex: 0,
          exerciseRef: { source: 'db', exerciseId },
        });
        tx.objectStore('sets').put({
          ...base,
          id: `${id}-s`,
          workoutExerciseId: `${id}-e`,
          orderIndex: 0,
          type: 'working',
          weight: 60,
          reps: 10,
          rir: 1,
          rirIsPlus: false,
          completedAt: startedAt + 600_000,
        });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, workouts);
}

/** Opens History with its button on the Workout tab. */
export async function openHistory(page: Page) {
  const button = page.getByRole('link', { name: 'History', exact: true });
  await expect(button).toBeVisible();
  await button.click();
}
