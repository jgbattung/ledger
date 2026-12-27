import { expect, test } from '@playwright/test';
import { finishedWorkout, typeCell } from './edit-past-workouts-helpers';
import { openHistory, seedHistory, type HistoryWorkout } from './history-helpers';

const DAY = 86_400_000;

test('search, filter and place in the list survive opening a workout beyond the first 30 rows', async ({
  page,
}) => {
  // A cold dev server takes about 10 seconds to serve the first page.
  test.setTimeout(120_000);
  const newest = new Date(2026, 11, 20, 18).getTime();
  const strength = { id: 'p-strength', name: 'Strength Block' };
  const other = { id: 'p-other', name: 'Other Block' };
  // 60 workouts match both the filter and the search; the rest match only one of them.
  const workouts: HistoryWorkout[] = Array.from({ length: 60 }, (_, i) => ({
    id: `match-${i + 1}`,
    name: `Session ${i + 1}`,
    startedAt: newest - i * DAY,
    exerciseId: 'barbell-bench-press',
    program: strength,
  }));
  for (let i = 0; i < 5; i++) {
    const startedAt = newest - i * DAY - 7_200_000;
    workouts.push(
      { id: `squat-${i}`, name: 'Legs', startedAt, exerciseId: 'barbell-squat', program: strength },
      { id: `other-${i}`, name: 'Push', startedAt, exerciseId: 'barbell-bench-press', program: other },
    );
  }
  await page.goto('/workout');
  await expect(page.getByRole('heading', { level: 1, name: 'Workout' })).toBeVisible();
  await seedHistory(page, workouts);

  await openHistory(page);
  const rows = page.locator('a[href^="/workouts/"]');
  const searchField = page.getByRole('searchbox', { name: 'Search workouts' });
  // At phone speed: a filter picked just after typing must not drop the search.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  await searchField.fill('bench');
  await page.getByRole('button', { name: 'Program', exact: true }).click();
  await page.getByRole('dialog', { name: 'Program' }).getByRole('button', { name: /Strength Block/ }).click();
  await expect(page.locator('a[href^="/workouts/other-"], a[href^="/workouts/squat-"]')).toHaveCount(0);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

  // Scrolling to the end reaches every workout, and nothing twice.
  await expect(async () => {
    await rows.last().scrollIntoViewIfNeeded();
    await expect(rows).toHaveCount(60, { timeout: 250 });
  }).toPass({ timeout: 15_000 });
  await expect(rows.last()).toHaveAttribute('href', '/workouts/match-60');

  // Only the list scrolls: at its end the page itself has nowhere to go, so the header stays.
  const pageOffset = await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    return window.scrollY;
  });
  expect(pageOffset).toBe(0);
  await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeInViewport({ ratio: 1 });

  const target = page.locator('a[href="/workouts/match-45"]');
  await target.scrollIntoViewIfNeeded();
  await expect(target).toBeInViewport({ ratio: 1 });
  const before = (await target.boundingBox())!.y;
  await target.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Session 45' })).toBeVisible();

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(searchField).toHaveValue('bench');
  await expect(page.getByRole('button', { name: 'Clear Program filter' })).toBeVisible();
  await expect(target).toBeInViewport({ ratio: 1 });
  await expect
    .poll(async () => Math.abs((await target.boundingBox())!.y - before))
    .toBeLessThanOrEqual(2);
  await expect(page.locator('a[href^="/workouts/other-"], a[href^="/workouts/squat-"]')).toHaveCount(0);
});

test('a workout edited from History shows its new totals on return', async ({ page }) => {
  test.setTimeout(120_000);
  const id = await finishedWorkout(page);
  await page.goto('/workout');
  await openHistory(page);
  const row = page.locator(`a[href="/workouts/${id}"]`);
  // 6 sets of 1000 kg x 10.
  await expect(row).toContainText('6 sets · 60,000 kg');

  await row.click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await typeCell(page, 'Set 1 weight in kilograms', ['8', '0']);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/workouts\/[^/]+$/);
  // The app is never reloaded, so a remembered list would still show the old total.
  // Saving leaves a second summary entry in the browser history: go back until the list.
  await expect(async () => {
    await page.getByRole('button', { name: 'Back', exact: true }).click({ timeout: 1000 });
    await expect(page).toHaveURL(/\/history$/, { timeout: 1000 });
  }).toPass({ timeout: 10_000 });

  // 80 x 10 + 5 x (1000 x 10).
  await expect(row).toContainText('6 sets · 50,800 kg');
});
