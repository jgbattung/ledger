import { expect, test } from '@playwright/test';
import { finishedWorkout, typeCell } from './edit-past-workouts-helpers';
import { addExercises, configureExercise, renameDay } from './program-builder-helpers';
import { goOffline, readStore, seedActiveProgram } from './workout-loop-helpers';

// The offline audit (AC18): one journey per group of features that has no offline
// test of its own. Each one waits for the precache once, so they stay long rather
// than many. Runs against `vite preview` of the prod build (offline-chrome).
test.beforeEach(async ({ page, context }) => {
  test.setTimeout(120_000);
  await goOffline(page, context);
});

test('the Library shows an exercise with its photo and keeps a new custom exercise while offline', async ({
  page,
}) => {
  await page.getByRole('link', { name: 'More' }).click();
  await page.getByRole('link', { name: 'Exercise Library' }).click();
  await page.getByLabel('Search exercises').fill('barbell bench press');
  await page.getByRole('link', { name: /^Barbell Bench Press/ }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Barbell Bench Press' })).toBeVisible();
  await expect
    .poll(() =>
      page
        .getByRole('img', { name: 'Start position' })
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBeGreaterThan(0);

  await page.goto('/exercises/new');
  await page.getByLabel('Name').fill('Offline Sissy Squat');
  await page.getByRole('button', { name: /^Primary/ }).click();
  await page.getByRole('radio', { name: /^Lower body/ }).click();
  await page.getByRole('button', { name: /^Quads/ }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('radio', { name: 'Compound' }).click();
  await page.getByRole('button', { name: 'Save exercise' }).click();
  await expect(page).toHaveURL(/\/exercises\/custom\/[^/]+$/);

  await page.goto('/more/library?q=Offline%20Sissy%20Squat');
  await expect(page.getByRole('link', { name: /^Offline Sissy Squat/ })).toContainText('Custom');
});

test('a program can be built, activated and rotated while offline', async ({ page }) => {
  await page.getByRole('link', { name: 'Workout', exact: true }).click();
  await page.getByRole('link', { name: 'Create your first program' }).click();
  await page.getByLabel('Program name').fill('Offline');
  await page.getByRole('button', { name: 'Continue' }).click();
  await renameDay(page, 'Push');
  await addExercises(page, 'bench press', [/^Barbell Bench Press/]);
  await configureExercise(page, 'Barbell Bench Press', { sets: '3', min: '8', max: '12' });
  await page.getByRole('button', { name: 'Day', exact: true }).click();
  await renameDay(page, 'Rest');
  await page.getByRole('button', { name: 'Activate', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Active Program' })).toBeVisible();

  await page.getByRole('checkbox', { name: 'Mark Rest done' }).click();
  // The card reloads from Dexie, so this also waits for the write to land.
  await expect(page.getByText('1 workout · 1 of 2 done')).toBeVisible();
  await page.reload();
  await expect(page.getByText('1 workout · 1 of 2 done')).toBeVisible();
});

test('a warm-up, an L/R set and a running rest timer survive a reload while offline', async ({
  page,
}) => {
  await seedActiveProgram(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Start workout' }).click();
  await expect(page).toHaveURL(/\/session$/);

  await page.getByRole('checkbox', { name: 'Mark warm-up 1 done' }).click();
  await expect(page.getByRole('button', { name: 'Warm Up 1/2' })).toBeVisible();

  await page.getByRole('button', { name: 'L/R', exact: true }).click();
  const leftWeight = page.getByRole('button', { name: 'Set 1 left weight in kilograms' });
  // The left reps label carries more text after its name.
  const leftReps = page.getByRole('button', { name: /^Set 1 left reps/ });
  const rightWeight = page.getByRole('button', { name: 'Set 1 right weight in kilograms' });
  const rightReps = page.getByRole('button', { name: 'Set 1 right reps' });
  const pad = page.getByRole('group', { name: 'Number pad' });
  for (const [cell, value] of [
    [leftWeight, '20'],
    [leftReps, '9'],
    [rightWeight, '22'],
    [rightReps, '7'],
  ] as const) {
    await cell.click();
    for (const digit of value) await pad.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Hide keypad' }).click();
  await page.getByRole('checkbox', { name: 'Mark set 1 done' }).click();
  const timer = page.getByRole('button', { name: /^Rest timer, [23]:\d\d left$/ });
  await expect(timer).toBeVisible();
  // Writes go through to IndexedDB in the background; wait for both ticks.
  await expect
    .poll(async () =>
      (await readStore<{ completedAt?: number }>(page, 'sets')).filter((s) => s.completedAt != null)
        .length,
    )
    .toBe(2);

  await page.reload();
  await expect(page.getByRole('checkbox', { name: 'Mark set 1 not done' })).toBeVisible();
  await expect(leftWeight).toHaveText('20');
  await expect(leftReps).toContainText('9');
  await expect(rightWeight).toHaveText('22');
  await expect(rightReps).toHaveText('7');
  await expect(page.getByRole('button', { name: 'Warm Up 1/2' })).toBeVisible();
  await expect(timer).toBeVisible();
});

test('editing a past workout updates History and records, in the chosen unit, while offline', async ({
  page,
}) => {
  await finishedWorkout(page, 100);
  const volume = page.locator('dl').getByText('Volume').locator('..').locator('dd');
  // 6 sets of 100 kg x 10.
  await expect(volume).toContainText('6,000');

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await typeCell(page, 'Set 1 weight in kilograms', ['1', '2', '0']);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/workouts\/[^/]+$/);
  await expect(volume).toContainText('6,200');

  await page.goto('/exercises/db/barbell-bench-press?tab=history');
  const history = page.getByRole('tabpanel').getByRole('link', { name: /^Open workout, / }).first();
  await expect(history).toContainText('120 kg × 10');
  await page.getByRole('tab', { name: 'Progress' }).click();
  const repMaxes = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: /^Rep maxes/ }) });
  await expect(repMaxes.getByRole('listitem').nth(9)).toContainText('120 kg × 10');

  await page.goto('/more/settings');
  await page.getByRole('radiogroup', { name: 'Units' }).getByRole('radio', { name: 'lb' }).click();
  await expect
    .poll(async () => (await readStore<{ unit: string }>(page, 'settings'))[0]?.unit)
    .toBe('lb');
  await page.goto('/exercises/db/barbell-bench-press?tab=history');
  await expect(history).toContainText('264.6 lb × 10');
});
