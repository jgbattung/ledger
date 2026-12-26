import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { goOffline, readStore, seedActiveProgram } from './workout-loop-helpers';

const ALL_BYTES = Array.from({ length: 256 }, (_, i) => i);

/** Stores the only photo with these bytes, straight into IndexedDB. */
async function putPhoto(page: Page, bytes: number[], type: string) {
  await page.evaluate(
    async (photo) => {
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
          blob: new Blob([Uint8Array.from(photo.bytes)], { type: photo.type }),
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    { bytes, type },
  );
}

/** The type and bytes of every stored photo. */
async function readPhotos(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('ledger');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const rows = await new Promise<{ blob: Blob }[]>((resolve, reject) => {
      const request = db.transaction('photos', 'readonly').objectStore('photos').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return Promise.all(
      rows.map(async ({ blob }) => ({
        type: blob.type,
        bytes: [...new Uint8Array(await blob.arrayBuffer())],
      })),
    );
  });
}

async function renameProgram(page: Page, name: string) {
  await page.evaluate(async (newName) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('ledger');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('programs', 'readwrite');
      const store = tx.objectStore('programs');
      const request = store.getAll();
      request.onsuccess = () => store.put({ ...request.result[0], name: newName });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, name);
}

/** Picks the file through the row's file picker and confirms the preview. */
async function restore(page: Page, contents: string) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^Restore from backup/ }).click();
  await (await chooser).setFiles({
    name: 'ledger-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(contents),
  });
  await page
    .getByRole('dialog', { name: 'Restore this backup?' })
    .getByRole('button', { name: 'Replace my data' })
    .click();
}

const programNames = async (page: Page) =>
  (await readStore<{ name: string }>(page, 'programs')).map((program) => program.name);

// Runs against `vite preview` of the prod build (offline-chrome project). Only a
// real browser can store a photo and reload the page.
test('Restore from backup brings back the exported data while offline, and a failed restore changes nothing', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await goOffline(page, context);
  await seedActiveProgram(page, { name: 'Backed-up program' });
  await putPhoto(page, ALL_BYTES, 'image/jpeg');

  await page.getByRole('link', { name: 'More' }).click();
  await page.getByRole('link', { name: 'Data & export' }).click();
  const restoreRow = page.getByRole('button', { name: /^Restore from backup/ });
  await expect(restoreRow).toBeVisible();

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup' }).click();
  const backup = await readFile(await (await download).path(), 'utf8');

  await renameProgram(page, 'Changed program');
  await putPhoto(page, [1, 2, 3], 'image/png');

  let loads = 0;
  page.on('load', () => {
    loads += 1;
  });

  // One row listed twice makes the write fail partway.
  const broken = JSON.parse(backup);
  broken.tables.programs.push(broken.tables.programs[0]);
  await restore(page, JSON.stringify(broken));
  await expect(page.getByRole('alert')).toHaveText(
    "Couldn't restore this backup. Your data wasn't changed.",
  );
  expect(await programNames(page)).toEqual(['Changed program']);
  expect(await readPhotos(page)).toEqual([{ type: 'image/png', bytes: [1, 2, 3] }]);

  const reloaded = page.waitForEvent('load');
  await restore(page, backup);
  await reloaded;

  await expect(restoreRow).toBeVisible();
  expect(await readPhotos(page)).toEqual([{ type: 'image/jpeg', bytes: ALL_BYTES }]);
  await page.getByRole('link', { name: 'Workout', exact: true }).click();
  await expect(page.getByText('Backed-up program')).toBeVisible();
  await expect(page.getByText('Changed program')).toHaveCount(0);

  // Only the restore that succeeded reloaded the page.
  expect(loads).toBe(1);
});
