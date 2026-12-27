import { expect, test } from '@playwright/test';
import { NOW, seedWorkouts } from './levels-helpers';
import { goOffline } from './workout-loop-helpers';

// Runs against `vite preview` of the prod build (offline-chrome project).
test('the Dashboard widgets open offline with the year grid, the weekly bars and the records drawn', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await page.clock.setFixedTime(NOW);
  await goOffline(page, context);
  // Two complete weeks and the current one, so three bars.
  await seedWorkouts(page, [
    { day: '2026-12-08', sets: { 'barbell-bench-press': 4 } },
    { day: '2026-12-15', sets: { 'barbell-bench-press': 6 }, weight: 40 },
    { day: '2026-12-22', sets: { 'barbell-curl': 3 } },
  ]);
  await page.goto('/');

  const grid = page.getByRole('img', { name: /^Workout days in 2026: 3\./ });
  await expect(grid).toBeVisible();
  const fillOf = (day: string) =>
    grid.locator(`[data-day="${day}"]`).evaluate((square) => getComputedStyle(square).fill);
  expect(await fillOf('2026-12-15')).not.toBe(await fillOf('2026-12-16'));

  const chart = page.getByRole('img', { name: /^Working sets a week\./ });
  await expect(chart).toBeVisible();
  await expect(chart.locator('.recharts-bar-rectangle path')).toHaveCount(3);

  await expect(page.locator('a[href="/workouts/2026-12-15"]')).toContainText('40 kg × 10');
});
