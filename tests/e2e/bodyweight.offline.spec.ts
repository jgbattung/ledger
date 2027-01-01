import { expect, test } from '@playwright/test';
import { goOffline } from './workout-loop-helpers';

const NOW = new Date(2027, 0, 1, 7, 10);

// Runs against `vite preview` of the prod build (offline-chrome project).
test('a second bodyweight entry logged offline and the chart survive a reload', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await page.clock.setFixedTime(NOW);
  await goOffline(page, context);
  await page.evaluate(async (measuredAt) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('ledger');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('bodyMetrics', 'readwrite');
      tx.objectStore('bodyMetrics').put({
        id: 'first', type: 'bodyweight', value: 79.2, measuredAt,
        createdAt: measuredAt, updatedAt: measuredAt, deletedAt: null,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, NOW.getTime() - 7 * 86_400_000);

  await page.goto('/more/bodyweight');
  await expect(page.getByRole('heading', { level: 1, name: 'Bodyweight' })).toBeVisible();
  await page.getByRole('button', { name: 'Log bodyweight' }).click();
  const sheet = page.getByRole('dialog', { name: 'Log bodyweight' });
  await sheet.getByLabel(/^Weight/).fill('78.4');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('button', { name: /78\.4 kg/ })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('button', { name: /78\.4 kg/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /79\.2 kg/ })).toBeVisible();
  const chart = page.getByRole('img', { name: /^Bodyweight in kg, 2 entries, 25 Dec 2026 to 1 Jan 2027\./ });
  await expect(chart).toBeVisible();
  await expect(chart.locator('path.recharts-line-curve')).toHaveCount(1);
});
