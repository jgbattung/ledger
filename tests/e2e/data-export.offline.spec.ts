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
