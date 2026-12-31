import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { provision, snapshot, storagePage } from './launch-storage';

test.use({ serviceWorkers: 'block' });

const schema = JSON.parse(readFileSync('tests/fixtures/launch/v1/schema.json', 'utf8'));
const paused = JSON.parse(readFileSync('tests/fixtures/launch/v1/paused.db.json', 'utf8'));
const future = schema.version + 10;

async function upgrade(page: Page, abort: boolean) {
  return page.evaluate(async ({ version, abort }) => {
    const held = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('ledger');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return new Promise((resolve, reject) => {
      let blocked = false;
      let wrote = false;
      const request = indexedDB.open('ledger', version);
      request.onblocked = () => {
        blocked = true;
        held.close();
      };
      request.onupgradeneeded = () => {
        const tx = request.transaction!;
        const store = tx.objectStore('settings');
        const read = store.get('settings');
        read.onsuccess = () => {
          const write = store.put({ ...read.result, futureField: 'retained' });
          write.onsuccess = () => {
            wrote = true;
            // An uncaught exception in an IDB handler aborts the upgrade.
            if (abort) throw new Error('Synthetic migration failure');
          };
        };
      };
      request.onerror = () => {
        if (request.error?.name === 'AbortError') resolve({ blocked, wrote, committed: false });
        else reject(request.error);
      };
      request.onsuccess = () => {
        request.result.close();
        resolve({ blocked, wrote, committed: true });
      };
    });
  }, { version: future, abort });
}

test('aborting a blocked migration rolls back the sentinel and leaves launch data usable', async ({ page }) => {
  await provision(page, schema, paused);
  const before = await snapshot(page);
  expect(await upgrade(page, true)).toEqual({ blocked: true, wrote: true, committed: false });
  expect(await snapshot(page)).toEqual(before);
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Open workout, Pull' })).toBeVisible();
  expect(await snapshot(page)).toEqual(before);
});

for (const race of [false, true]) {
  test('a compatible reader recovers the committed upgrade ' + (race ? 'after stale discovery' : 'after startup rejection'), async ({ page }) => {
    await provision(page, schema, paused);
    expect(await upgrade(page, false)).toEqual({ blocked: true, wrote: true, committed: true });
    const before = await snapshot(page);
    expect(before.version).toBe(future);
    expect(before.stores.settings[0].futureField).toBe('retained');
    if (race) {
      // Model the version list observed immediately before another tab committed.
      await page.addInitScript(old => {
        indexedDB.databases = async () => [{ name: 'ledger', version: old }];
      }, schema.version);
    }
    const rejected = page.waitForEvent('console', msg => msg.text().includes('Could not open local workout data'));
    await page.goto('/');
    await rejected;
    await expect(page.locator('#root')).toBeEmpty();
    await storagePage(page);
    expect((await snapshot(page)).version).toBe(future);
    expect(await snapshot(page, future)).toEqual(before);
  });
}
