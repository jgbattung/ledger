import { readFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { confirmRestore, downloadBackup, pickBackup, restore, saveSafetyCopy } from './backup-helpers';
import { provision, snapshot } from './launch-storage';
import { renameDay } from './program-builder-helpers';
import { goOffline } from './workout-loop-helpers';

// Runs against `vite preview` of the prod build (offline-chrome project). Only a
// real browser can store a photo, reload the page and open a second tab.

type Row = Record<string, unknown> & { id: string };

const launch = (name: string) => readFileSync(`tests/fixtures/launch/v1/${name}.json`, 'utf8');

const rowsOf = async (page: Page, table: string): Promise<Row[]> => (await snapshot(page)).stores[table];

test('a restore replaces everything offline, reloads once and says so once', async ({ page, context }) => {
  test.setTimeout(120_000);
  const file = JSON.parse(launch('paused'));
  await goOffline(page, context);
  await page.goto('/more/data');
  const before = await snapshot(page);
  let loads = 0;
  page.on('load', () => {
    loads += 1;
  });

  const damaged = structuredClone(file);
  damaged.tables.programs.push(damaged.tables.programs[0]);
  await pickBackup(page, JSON.stringify(damaged));
  await expect(page.getByRole('alert')).toContainText('This copy is damaged.');
  expect(await snapshot(page)).toEqual(before);
  expect(loads).toBe(0);

  const reloaded = page.waitForEvent('load');
  await restore(page, JSON.stringify(file));
  await reloaded;

  const notice = page.getByRole('status').filter({ hasText: 'Backup restored' });
  await expect(notice).toContainText('4 workouts restored.');
  await expect(page.getByRole('button', { name: 'Done' })).toBeFocused();
  expect(loads).toBe(1);
  expect(await rowsOf(page, 'photos')).toEqual(file.tables.photos);

  await page.reload();
  await expect(page.getByRole('button', { name: /^Restore from backup/ })).toBeVisible();
  // The bar shows once the restored data is read, so the notice had its chance.
  const workoutBar = page.getByRole('link', { name: 'Open workout, Pull' });
  await expect(workoutBar).toBeVisible();
  await expect(notice).toHaveCount(0);

  await workoutBar.click();
  await expect(page.getByRole('checkbox', { name: 'Mark set 1 not done' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Mark set 2 done' })).not.toBeChecked();
});

test('a second tap on "I kept the file" does not press "Replace my data" under it', async ({ page, context }) => {
  test.setTimeout(120_000);
  await provision(page, JSON.parse(launch('schema')), JSON.parse(launch('finished.db')));
  await goOffline(page, context);
  await page.goto('/more/data');
  await pickBackup(page, launch('paused'));
  await expect(page.getByRole('dialog', { name: 'Save your current data first' })).toBeVisible();
  await downloadBackup(page);
  const before = await snapshot(page);
  const middleOf = async (name: string) => {
    const { x, y, width, height } = (await page.getByRole('button', { name }).boundingBox())!;
    return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) };
  };
  const point = await middleOf('I kept the file');
  // Holds the button's guard open, so a slow machine cannot outlast it.
  const hold = await page.addStyleTag({ content: 'button { animation-play-state: paused !important; }' });

  await page.touchscreen.tap(point.x, point.y);
  const sheet = page.getByRole('dialog', { name: 'Restore this file?' });
  await expect(sheet).toBeVisible();
  // The new sheet has slid in and its button is where the finger is.
  await expect.poll(() => middleOf('Replace my data')).toEqual(point);
  await page.touchscreen.tap(point.x, point.y);

  await expect(sheet.getByRole('button', { name: 'Replace my data' })).toBeEnabled();
  expect(await snapshot(page)).toEqual(before);

  await hold.evaluate((style) => (style as Element).remove());
  await confirmRestore(page);
  await expect(page.getByRole('status').filter({ hasText: 'Backup restored' })).toBeVisible();
});

test.describe('a change in a second tab after the preview', () => {
  /** The file to restore. Its program has another name than the phone's. */
  const incoming = () => {
    const file = JSON.parse(launch('finished'));
    file.tables.programs.find((row: Row) => row.id === 'block').name = 'From the file';
    return JSON.stringify(file);
  };

  /** Two offline tabs on a launch database, which has no local revision yet. */
  async function openTabs(page: Page, context: BrowserContext) {
    const rows = JSON.parse(launch('finished.db'));
    const program = rows.programs.find((row: Row) => row.id === 'block');
    // Already waiting to sync, so a repeated clock value leaves the outbox as it is.
    rows.syncState.push({ table: 'programs', recordId: 'block', dirtyAt: program.updatedAt });
    await provision(page, JSON.parse(launch('schema')), rows);
    await goOffline(page, context);
    await page.goto('/more/data');
    const second = await context.newPage();
    await second.goto('/more/data');
    await expect(second.getByRole('button', { name: /^Restore from backup/ })).toBeVisible();
    return second;
  }

  async function expectRefused(page: Page) {
    await expect(page.getByRole('alert')).toContainText('Your data changed');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }

  test('through the app keeps the edit and asks for a new safety copy', async ({ page, context }) => {
    test.setTimeout(180_000);
    const second = await openTabs(page, context);
    let loads = 0;
    page.on('load', () => {
      loads += 1;
    });
    const editProgram = async (from: string, to: string) => {
      await second.goto('/programs/block');
      await second.getByRole('tab', { name: from }).click();
      await renameDay(second, to);
      await second.getByRole('button', { name: 'Save', exact: true }).click();
      await expect
        .poll(async () => (await rowsOf(second, 'programDays')).map((row) => row.name))
        .toContain(to);
    };
    const dayNames = async () => (await rowsOf(page, 'programDays')).map((row) => row.name).sort();

    await test.step('before the export', async () => {
      await pickBackup(page, incoming());
      await expect(page.getByRole('dialog', { name: 'Save your current data first' })).toBeVisible();
      await editProgram('Push', 'Heavy push');
      await page.getByRole('button', { name: 'Export backup' }).click();
      await expectRefused(page);
      expect(await dayNames()).toEqual(['Foundation', 'Heavy push', 'Pull']);
    });

    await test.step('after the acknowledgement', async () => {
      await pickBackup(page, incoming());
      await saveSafetyCopy(page);
      await editProgram('Pull', 'Heavy pull');
      await confirmRestore(page);
      await expectRefused(page);
      expect(await dayNames()).toEqual(['Foundation', 'Heavy pull', 'Heavy push']);
      expect(loads).toBe(0);
    });

    await test.step('a new safety copy holds the edits and allows the restore', async () => {
      await pickBackup(page, incoming());
      const copy = JSON.parse(await saveSafetyCopy(page));
      expect(copy.tables.programDays.map((row: Row) => row.name).sort()).toEqual([
        'Foundation', 'Heavy pull', 'Heavy push',
      ]);
      const reloaded = page.waitForEvent('load');
      await confirmRestore(page);
      await reloaded;
      await expect(page.getByRole('status').filter({ hasText: 'Backup restored' })).toBeVisible();
      expect((await rowsOf(page, 'programs')).map((row) => row.name)).toEqual(['From the file', 'Winter']);
    });
  });

  test('by the previous build keeps its data, though nothing marks the change', async ({ page, context }) => {
    test.setTimeout(180_000);
    const second = await openTabs(page, context);

    await test.step('a restore that differs in one photo byte', async () => {
      await pickBackup(page, incoming());
      await saveSafetyCopy(page);
      // As its restore does it: every store cleared and filled in one transaction.
      const bytes = await second.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('ledger');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const names = [...db.objectStoreNames];
        const read = db.transaction(names);
        const rows = new Map(
          await Promise.all(
            names.map(async (name) => {
              const all = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
                const request = read.objectStore(name).getAll();
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
              });
              return [name, all] as const;
            }),
          ),
        );
        const [photo] = rows.get('photos') as { blob: Blob }[];
        const changed = new Uint8Array(await photo.blob.arrayBuffer());
        changed[2] ^= 1;
        photo.blob = new Blob([changed], { type: photo.blob.type });
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(names, 'readwrite');
          for (const name of names) {
            tx.objectStore(name).clear();
            for (const row of rows.get(name)!) tx.objectStore(name).add(row);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        db.close();
        return [...changed];
      });
      const before = await snapshot(page);
      expect(before.stores.settings[0]).not.toHaveProperty('device');

      await confirmRestore(page);
      await expectRefused(page);
      expect(await snapshot(page)).toEqual(before);
      const [photo] = before.stores.photos as { blob: { $blob: { base64: string } } }[];
      expect([...Buffer.from(photo.blob.$blob.base64, 'base64')]).toEqual(bytes);
    });

    await test.step('a program edit at a repeated clock value', async () => {
      await pickBackup(page, incoming());
      await saveSafetyCopy(page);
      const outbox = await rowsOf(page, 'syncState');
      await second.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('ledger');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(['programs', 'syncState'], 'readwrite');
          const programs = tx.objectStore('programs');
          const marks = tx.objectStore('syncState');
          const program = programs.get('block');
          program.onsuccess = () => programs.put({ ...program.result, name: 'Edited in the old tab' });
          const mark = marks.get(['programs', 'block']);
          mark.onsuccess = () => marks.put(mark.result);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        db.close();
      });
      expect(await rowsOf(page, 'syncState')).toEqual(outbox);

      await confirmRestore(page);
      await expectRefused(page);
      expect((await rowsOf(page, 'programs')).map((row) => row.name)).toEqual(['Edited in the old tab', 'Winter']);
    });

    await pickBackup(page, incoming());
    await expect(page.getByRole('dialog', { name: 'Save your current data first' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'I kept the file' })).toHaveCount(0);
  });
});
