import { expect, test } from '@playwright/test';
import { goOffline } from './workout-loop-helpers';

// Dec 26, 01:30 in Manila is still Dec 25 in UTC, so a UTC file name would show.
test.use({ timezoneId: 'Asia/Manila' });

// Runs against `vite preview` of the prod build (offline-chrome project).
test('Export now on the Dashboard banner backs up offline and clears the banner for good', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  const now = new Date('2026-12-25T17:30:00Z');
  await page.clock.setFixedTime(now);
  await goOffline(page, context);

  // Nothing in the app can move the first launch back, so age the row directly.
  await page.evaluate(async (createdAt) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('ledger');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('settings', 'readwrite');
      const store = tx.objectStore('settings');
      const read = store.get('settings');
      read.onsuccess = () => store.put({ ...read.result, createdAt });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, now.getTime() - 9 * 24 * 60 * 60 * 1000);
  await page.reload();

  const banner = page.getByRole('region', { name: 'Backup reminder' });
  await expect(banner).toContainText('No backup in 9 days');

  const download = page.waitForEvent('download');
  await banner.getByRole('button', { name: 'Export now' }).click();
  expect((await download).suggestedFilename()).toBe('ledger-backup-2026-12-26.json');
  await expect(banner).toHaveCount(0);

  // The Data page proves the stored settings are loaded before the banner's absence is read.
  await page.reload();
  await page.getByRole('link', { name: 'More' }).click();
  await page.getByRole('link', { name: 'Data & export' }).click();
  await expect(page.getByText('Today', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Dashboard' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  await expect(banner).toHaveCount(0);
});
