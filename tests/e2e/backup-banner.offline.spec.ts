import { expect, test, type Page } from '@playwright/test';
import { goOffline, readStore } from './workout-loop-helpers';

// Dec 26, 01:30 in Manila is still Dec 25 in UTC, so a UTC file name would show.
test.use({ timezoneId: 'Asia/Manila' });

const DAY_MS = 24 * 60 * 60 * 1000;

/** Nothing in the app can move the first launch back, so age the row directly. */
async function ageFirstLaunch(page: Page, createdAt: number) {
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
  }, createdAt);
}

// Runs against `vite preview` of the prod build (offline-chrome project).
test('Export now on the Dashboard banner backs up offline and clears the banner for good', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  const now = new Date('2026-12-25T17:30:00Z');
  await page.clock.setFixedTime(now);
  await goOffline(page, context);

  await ageFirstLaunch(page, now.getTime() - 9 * DAY_MS);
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

type StoredSettings = {
  unit: string;
  backup: { lastExportAt?: number; reminderSnoozedUntil?: number };
  device?: { generation: string; revision: number };
};

test('a snooze, an export and a preference from three open tabs all survive', async ({ page, context }) => {
  test.setTimeout(120_000);
  const now = new Date('2026-12-25T17:30:00Z');
  await context.clock.setFixedTime(now);
  await goOffline(page, context);
  await ageFirstLaunch(page, now.getTime() - 9 * DAY_MS);
  await page.reload();

  // Every tab has loaded the same settings before any of them writes.
  const later = page.getByRole('region', { name: 'Backup reminder' }).getByRole('button', { name: 'Later' });
  await expect(later).toBeVisible();
  const dataTab = await context.newPage();
  await dataTab.goto('/more/data');
  await expect(dataTab.getByText('Never', { exact: true })).toBeVisible();
  const settingsTab = await context.newPage();
  await settingsTab.goto('/more/settings');
  const pounds = settingsTab.getByRole('radiogroup', { name: 'Units' }).getByRole('radio', { name: 'lb' });
  await expect(pounds).toBeVisible();
  const stored = async () => (await readStore<StoredSettings>(page, 'settings'))[0];
  const before = await stored();

  const download = dataTab.waitForEvent('download');
  await Promise.all([
    later.click(),
    dataTab.getByRole('button', { name: 'Export backup' }).click(),
    pounds.click(),
    download,
  ]);
  await expect(dataTab.getByText('Today', { exact: true })).toBeVisible();
  await expect(later).toHaveCount(0);

  const expected = {
    unit: 'lb',
    backup: { lastExportAt: now.getTime(), reminderSnoozedUntil: now.getTime() + 7 * DAY_MS },
    // Only the preference is an edit.
    device: { generation: before.device?.generation, revision: (before.device?.revision ?? 0) + 1 },
  };
  await expect.poll(stored).toMatchObject(expected);
  await Promise.all([page, dataTab, settingsTab].map((tab) => tab.reload()));
  await expect(dataTab.getByText('Today', { exact: true })).toBeVisible();
  await expect(pounds).toBeChecked();
  expect(await stored()).toMatchObject(expected);
});
