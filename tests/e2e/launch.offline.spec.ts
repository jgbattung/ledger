import { readFileSync, readdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { downloadBackup, restore } from './backup-helpers';
import { provision, snapshot } from './launch-storage';

const root = 'tests/fixtures/launch';
const clock = 1_800_000_000_000;

async function recover(page: Page, contents: string) {
  await page.goto('/more/data');
  const reload = page.waitForEvent('load');
  await restore(page, contents);
  await reload;
}

async function visibleResults(page: Page, paused: boolean) {
  await page.goto('/');
  const today = page.getByRole('region', { name: paused ? 'Ongoing' : 'Up next' });
  await expect(today).toContainText('Cycle 2 of 4');
  await expect(today.getByRole('heading', { name: 'Pull' })).toBeVisible();
  await expect(today.getByRole('img', { name: 'Day 2 of 2: 1 done' })).toBeVisible();
  if (paused) {
    await expect(page.getByLabel('Workout duration, paused')).toBeVisible();
    await page.getByRole('link', { name: 'Open workout, Pull' }).click();
    await expect(page.getByRole('checkbox', { name: 'Mark set 1 not done' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Mark set 2 done' })).not.toBeChecked();
  }
  await page.goto('/history');
  const history = page.locator('a[href^="/workouts/"]');
  await expect(history).toHaveCount(4);
  for (const [index, id] of ['w2', 'w1', 'w0'].entries()) {
    await expect(history.nth(index)).toHaveAttribute('href', '/workouts/' + id);
    await expect(history.nth(index)).toContainText(index === 1 ? 'Pull' : 'Push');
  }
  await expect(history.last()).toHaveAttribute('href', '/workouts/w9');
  await expect(history.last()).toContainText('Foundation');
  await expect(history.last()).toContainText('Winter');
  await history.first().click();
  const records = page.getByRole('region', { name: /New records/ });
  await expect(records).toContainText('Barbell Bench Press');
  await expect(records.getByRole('listitem')).toHaveText([
    /Heaviest weight.*62\.5 kg × 8.*Previous best 50 kg × 8/,
    /Best for 8 reps.*62\.5 kg × 8.*Previous best 50 kg × 8/,
  ]);
}

for (const version of readdirSync(root).filter(name => /^v\d+$/.test(name))) {
  const file = (name: string) => readFileSync(root + '/' + version + '/' + name, 'utf8');
  for (const state of ['finished', 'paused']) {
    for (const source of ['database', 'file']) {
      test(`${version} ${state} ${source} survives launch and a clean backup round trip`, async ({ page, browser, baseURL }) => {
        test.setTimeout(120_000);
        const { expected, launch } = await import('../fixtures/launch/' + version + '/expected.ts');
        const paused = state === 'paused';
        const tables = expected(paused);
        const [settings] = tables.settings;
        const original = file(state + '.json');
        const launchTime = launch.exportedAt[state];
        const outbox = Object.entries<{ id: string }[]>(tables).flatMap(([table, rows]) =>
          rows.map(row => ({ table, recordId: row.id, dirtyAt: clock })),
        );
        const envelope = (exportedAt: number) => ({
          format: 'ledger-backup', schemaVersion: launch.schemaVersion, appName: launch.appName, exportedAt, tables,
        });
        const check = async (target: Page, native: boolean) => {
          await expect(target.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
          const { stores, version: physical } = await snapshot(target);
          expect(physical).toBe(launch.nativeVersion);
          const { syncState, ...rows } = stores;
          // Only a restore starts a local revision. Opening and exporting add none.
          const { device, ...stored } = rows.settings[0];
          expect(device).toEqual(native ? undefined : { generation: expect.any(String), revision: 0 });
          expect({ ...rows, settings: [stored] }).toEqual(tables);
          expect(syncState).toEqual(native
            ? [{ table: 'sets', recordId: 's2', dirtyAt: 1790200000000 }]
            : expect.arrayContaining(outbox));
          if (!native) expect(syncState).toHaveLength(outbox.length);
          await visibleResults(target, paused);
        };

        await page.clock.setFixedTime(clock);
        if (source === 'database') {
          await provision(page, JSON.parse(file('schema.json')), JSON.parse(file(state + '.db.json')));
        } else {
          settings.backup = { lastExportAt: launchTime };
          expect(JSON.parse(original)).toEqual(envelope(launchTime));
          await recover(page, original);
          // The backup dates belong to the phone, and this one made no backup yet.
          settings.backup = {};
          settings.sync.lastPulledAt = {};
        }
        await page.goto('/');
        await check(page, source === 'database');
        await page.goto('/more/data');
        const download = await downloadBackup(page);
        settings.backup = { lastExportAt: clock };
        // A backup never holds the sync position, although the phone keeps its own.
        settings.sync.lastPulledAt = {};
        expect(JSON.parse(download)).toEqual(envelope(clock));
        await page.close();

        const clean = await browser.newContext({ baseURL });
        try {
          const destination = await clean.newPage();
          await destination.clock.setFixedTime(clock);
          await recover(destination, download);
          settings.backup = {};
          await destination.goto('/');
          await check(destination, false);
        } finally {
          await clean.close();
        }
      });
    }
  }
}
