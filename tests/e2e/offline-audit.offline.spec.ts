import { expect, test } from '@playwright/test';
import { addExercises, configureExercise, renameDay } from './program-builder-helpers';
import { goOffline } from './workout-loop-helpers';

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
