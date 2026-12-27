import { expect, test } from '@playwright/test';
import { NOW, seedWorkouts } from './levels-helpers';
import { goOffline } from './workout-loop-helpers';

// Runs against `vite preview` of the prod build (offline-chrome project).
test('Customize, the exercise picker and the optional widgets work offline', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.clock.setFixedTime(NOW);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await goOffline(page, context);
  await seedWorkouts(page, [
    { day: '2026-12-08', sets: { 'barbell-bench-press': 4 } },
    { day: '2026-12-15', sets: { 'barbell-bench-press': 6 }, weight: 40 },
  ]);
  await page.goto('/');

  const customize = page.getByRole('button', { name: 'Customize dashboard' });
  await expect(customize).toBeVisible();
  await customize.click();
  for (const widget of [/^Muscles trained/, /^Recent workouts/, /^Exercise progress/]) {
    await page.getByRole('button', { name: 'Add widget' }).click();
    await page.getByRole('dialog').getByRole('button', { name: widget }).click();
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Choose exercise' })).toBeVisible();
  await page.getByRole('button', { name: /^Barbell Bench Press/ }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();

  const muscles = page.getByRole('region', { name: 'Muscles trained' });
  await expect(muscles.getByRole('img', { name: /chest/i })).toBeVisible();
  await expect(muscles.locator('[data-muscle="chest"]').first()).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Recent workouts' }).locator('a[href="/workouts/2026-12-15"]'),
  ).toBeVisible();
  const progress = page.getByRole('region', { name: 'Barbell Bench Press' });
  await expect(progress.locator('.recharts-line-curve')).toBeVisible();
});
