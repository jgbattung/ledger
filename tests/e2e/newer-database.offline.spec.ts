import { expect, test } from '@playwright/test';
import { readStore } from './workout-loop-helpers';

test.use({ serviceWorkers: 'block' });

test('startup preserves a newer database for its compatible reader', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect.poll(async () => (await readStore(page, 'settings')).length).toBe(1);

  // Keep the origin and close the app's connections before simulating a later release.
  await page.route('**/storage-fixture', route =>
    route.fulfill({ contentType: 'text/html', body: '<title>Storage fixture</title>' }),
  );
  await page.goto('/storage-fixture');
  const newerVersion = await page.evaluate(async () => {
    const installed = (await indexedDB.databases()).find(db => db.name === 'ledger')!;
    const version = installed.version! + 10;
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('ledger', version);
      request.onupgradeneeded = () => {
        const tx = request.transaction!;
        tx.objectStore('settings').clear();
        tx.objectStore('syncState').clear();
        tx.objectStore('bodyMetrics').put({ id: 'future-metric', futureValue: 73 });
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
    return version;
  });

  await page.goto('/', { waitUntil: 'networkidle' });
  await page.goto('/storage-fixture');
  expect(await page.evaluate(() => indexedDB.databases())).toContainEqual({
    name: 'ledger',
    version: newerVersion,
  });
  expect(await readStore(page, 'bodyMetrics')).toEqual([{ id: 'future-metric', futureValue: 73 }]);
  expect(await readStore(page, 'settings')).toEqual([]);
  expect(await readStore(page, 'syncState')).toEqual([]);
});
