import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { goOffline } from './workout-loop-helpers';

// Dec 25, 01:30 in Manila is still Dec 24 in UTC, so a UTC file name would show.
test.use({ timezoneId: 'Asia/Manila' });

// Runs against `vite preview` of the prod build (offline-chrome project). This is
// also the only place a photo passes through a real IndexedDB on its way to the file.
test('Export backup downloads a backup with the exact photo bytes while offline', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await page.clock.setFixedTime(new Date('2026-12-24T17:30:00Z'));
  await goOffline(page, context);

  // Every byte value once, so any text round trip would corrupt it.
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('ledger');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('photos', 'readwrite');
      tx.objectStore('photos').put({
        id: 'photo-1',
        createdAt: 1,
        updatedAt: 1,
        deletedAt: null,
        pose: 'front',
        takenAt: 1,
        blob: new Blob([Uint8Array.from({ length: 256 }, (_, i) => i)], { type: 'image/jpeg' }),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });

  await page.getByRole('link', { name: 'More' }).click();
  const row = page.getByRole('link', { name: 'Data & export' });
  await expect(row).toBeVisible();
  await row.click();

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup' }).click();
  const file = await download;

  expect(file.suggestedFilename()).toBe('ledger-backup-2026-12-25.json');
  const backup = JSON.parse(await readFile(await file.path(), 'utf8'));
  expect(backup.tables.photos).toHaveLength(1);
  const { type, base64 } = backup.tables.photos[0].blob.$blob;
  expect(type).toBe('image/jpeg');
  expect([...Buffer.from(base64, 'base64')]).toEqual(Array.from({ length: 256 }, (_, i) => i));
});

test('Export sets as CSV downloads the logged set under local dates while offline', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await page.clock.setFixedTime(new Date('2026-12-24T17:30:00Z'));
  await goOffline(page, context);

  // Started Dec 23, 01:30 in Manila: Dec 22 in UTC.
  await page.evaluate(async (startedAt) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('ledger');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const base = { createdAt: 1, updatedAt: 1, deletedAt: null };
      const tx = db.transaction(['workouts', 'workoutExercises', 'sets'], 'readwrite');
      tx.objectStore('workouts').put({
        ...base,
        id: 'w1',
        name: 'Push',
        startedAt,
        finishedAt: startedAt + 3_600_000,
        status: 'finished',
      });
      tx.objectStore('workoutExercises').put({
        ...base,
        id: 'we1',
        workoutId: 'w1',
        orderIndex: 0,
        exerciseRef: { source: 'db', exerciseId: 'barbell-bench-press' },
      });
      tx.objectStore('sets').put({
        ...base,
        id: 's1',
        workoutExerciseId: 'we1',
        orderIndex: 0,
        type: 'working',
        weight: 62.5,
        reps: 8,
        rir: 1,
        rirIsPlus: false,
        completedAt: startedAt + 600_000,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, Date.parse('2026-12-22T17:30:00Z'));

  await page.getByRole('link', { name: 'More' }).click();
  await page.getByRole('link', { name: 'Data & export' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Data & export' })).toBeVisible();

  const exportRow = page.getByRole('button', { name: /Export sets as CSV/ });
  await expect(exportRow).toBeVisible();
  const download = page.waitForEvent('download');
  await exportRow.click();
  const file = await download;

  expect(file.suggestedFilename()).toBe('ledger-sets-2026-12-25.csv');
  const lines = (await readFile(await file.path(), 'utf8')).split('\r\n');
  expect(lines.slice(1)).toEqual([
    '2026-12-23,Push,,Barbell Bench Press,1,working,62.5,8,1,false,,,,,,,',
    '',
  ]);
});
