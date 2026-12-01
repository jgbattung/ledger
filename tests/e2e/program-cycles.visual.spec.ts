import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PPL_SIX, seedActiveProgram } from './program-rotation-helpers';

/**
 * LG-024 visual gate. An artifact generator, not an assertion suite: writes
 * full-viewport PNGs of the cycle UI, both themes, to
 * test-results/lg-024-screens/ for comparison with `.lavish/cycles-alignment.html`.
 * Tagged @visual; run with `npm run test:visual -- program-cycles.visual`.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(root, 'test-results', 'lg-024-screens');

const SCHEMES = ['light', 'dark'] as const;
type Scheme = (typeof SCHEMES)[number];

const SEVEN_DAYS = [...PPL_SIX, { name: 'Legs B', exercises: ['leg-press'] }];
const ALL_BUT_REST = PPL_SIX.filter((day) => day.name !== 'Rest').map((day) => day.name);

async function shot(page: Page, name: string, scheme: Scheme) {
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(OUT, `${name}-${scheme}.png`) });
}

/** A few finished workouts in cycles 0-7 so the completion stats are not empty. */
async function seedHistory(page: Page) {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('ledger');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const programs = await new Promise<{ id: string; name: string }[]>((resolve, reject) => {
      const request = db.transaction('programs').objectStore('programs').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const program = programs[0];
    const day = 86_400_000;
    const start = Date.now() - 60 * day;
    const rows: [string, Record<string, unknown>][] = [];
    for (let i = 0; i < 24; i++) {
      const startedAt = start + i * 2 * day;
      const base = { createdAt: startedAt, updatedAt: startedAt, deletedAt: null };
      const workoutId = crypto.randomUUID();
      const exerciseId = crypto.randomUUID();
      rows.push([
        'workouts',
        {
          id: workoutId,
          ...base,
          programId: program.id,
          programName: program.name,
          name: 'Push A',
          startedAt,
          finishedAt: startedAt + 3_600_000,
          status: 'finished',
          cycleIndexAtTime: Math.floor(i / 3),
        },
      ]);
      rows.push([
        'workoutExercises',
        {
          id: exerciseId,
          ...base,
          workoutId,
          orderIndex: 0,
          exerciseRef: { source: 'db', exerciseId: 'barbell-bench-press' },
        },
      ]);
      for (let s = 0; s < 4; s++) {
        rows.push([
          'sets',
          {
            id: crypto.randomUUID(),
            ...base,
            workoutExerciseId: exerciseId,
            orderIndex: s,
            type: 'working',
            weight: 80 + i,
            reps: 8,
            rir: 1,
            rirIsPlus: false,
            completedAt: startedAt + 600_000 + s * 120_000,
          },
        ]);
      }
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['workouts', 'workoutExercises', 'sets'], 'readwrite');
      for (const [store, row] of rows) tx.objectStore(store).put(row);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
}

for (const scheme of SCHEMES) {
  test.describe(`${scheme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    });

    test(`@visual workout tab counter (${scheme})`, async ({ page }) => {
      await seedActiveProgram(page, {
        doneDays: ['Push A', 'Pull A'],
        currentCycleIndex: 14,
        targetCycleCount: 16,
      });
      await expect(page.getByText('Cycle 15 of 16')).toBeVisible();
      await shot(page, 'workout-tab-counter', scheme);
      await page.goto('/');
      await expect(page.getByText(/Up next/)).toBeVisible();
      await shot(page, 'dashboard-eyebrow', scheme);
    });

    for (const [label, days] of [
      ['6-day', PPL_SIX],
      ['7-day', SEVEN_DAYS],
    ] as const) {
      test(`@visual settings stepper ${label} (${scheme})`, async ({ page }) => {
        await seedActiveProgram(page, { name: `Program ${label}`, days, targetCycleCount: 8 });
        await page.getByRole('link', { name: new RegExp(`Program ${label}`) }).click();
        await page.getByRole('button', { name: 'Program settings' }).click();
        await expect(
          page.getByText(label === '7-day' ? 'Number of weeks' : 'Number of cycles'),
        ).toBeVisible();
        await shot(page, `settings-stepper-${label}`, scheme);
      });
    }

    test(`@visual completion page (${scheme})`, async ({ page }) => {
      await seedActiveProgram(page, {
        doneDays: ALL_BUT_REST,
        currentCycleIndex: 7,
        targetCycleCount: 8,
      });
      await seedHistory(page);
      await page.goto('/');
      // Ticking the last day crosses the target and opens the completion page.
      await page.getByRole('checkbox', { name: 'Mark rest day done' }).click();
      await expect(page.getByRole('heading', { name: '8 cycles. Done.' })).toBeVisible();
      await shot(page, 'completion-page', scheme);
      await page.getByRole('button', { name: 'Close' }).click();
      await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    });

    test(`@visual home banner (${scheme})`, async ({ page }) => {
      await seedActiveProgram(page, { currentCycleIndex: 8, targetCycleCount: 8 });
      await page.goto('/');
      await expect(page.getByText('8 cycles done.')).toBeVisible();
      await shot(page, 'home-banner', scheme);
      await page.getByRole('button', { name: 'Options' }).click();
      await expect(page.getByRole('button', { name: /Wrap up program/ })).toBeVisible();
      await shot(page, 'home-banner-options', scheme);
    });
  });
}
