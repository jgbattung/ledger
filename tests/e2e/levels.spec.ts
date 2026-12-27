import { expect, test, type Page } from '@playwright/test';
import { NOW, seedWorkouts } from './levels-helpers';

// Over 8 weeks: chest 68 / 8, of which bench 40 / 8 and incline 28 / 8.
async function openLevelsAt8Weeks(page: Page) {
  await page.clock.setFixedTime(NOW);
  await page.goto('/workout');
  await page.getByRole('heading', { name: 'Workout', exact: true }).waitFor();
  await seedWorkouts(page, [
    { day: '2026-10-13', sets: { 'barbell-squat': 5 } },
    { day: '2026-11-03', sets: { 'barbell-bench-press': 20, 'incline-barbell-bench-press': 20 } },
    { day: '2026-12-01', sets: { 'arnold-dumbbell-press': 8, 'cable-lateral-raise': 16 } },
    { day: '2026-12-15', sets: { 'barbell-bench-press': 20, 'incline-barbell-bench-press': 8 } },
    { day: '2026-12-22', sets: { 'barbell-bench-press': 3 } },
  ]);
  await page.goto('/levels');
  const eight = page.getByRole('radio', { name: '8 weeks' });
  await expect(eight).toBeVisible();
  await eight.click();
  await expect(eight).toBeChecked();
}

const back = (page: Page) => page.getByRole('button', { name: 'Back' }).click();

test('tapping the front and the side delts on the map opens each own page with the chosen weeks', async ({
  page,
}) => {
  await openLevelsAt8Weeks(page);
  // Points inside each region of the front figure, in the drawing's own
  // coordinates (viewBox 44 90 640 1266). Both delts share one outline.
  for (const { x, y, path, title, average } of [
    { x: 240, y: 322, path: 'front-delts', title: 'Front delts', average: '1' },
    { x: 204, y: 346, path: 'side-delts', title: 'Side delts', average: '2' },
  ]) {
    const figure = page.getByRole('group', { name: 'Body map' }).locator('svg').first();
    const box = (await figure.boundingBox())!;
    const at = [box.x + ((x - 44) / 640) * box.width, box.y + ((y - 90) / 1266) * box.height] as const;
    if ((page.viewportSize()?.width ?? 0) <= 400) await page.touchscreen.tap(...at);
    else await page.mouse.click(...at);

    await expect(page).toHaveURL(new RegExp(`/levels/muscles/${path}\\?weeks=8$`));
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expect(page.getByText(new RegExp(`^${average} sets? a week on average`))).toBeVisible();
    await expect(page.getByRole('radio', { name: '8 weeks' })).toBeChecked();
    await back(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Levels' })).toBeVisible();
  }
});

test('a By muscle row opens the muscle, its exercises open Progress, and Back returns to Levels as it was left', async ({
  page,
}) => {
  await openLevelsAt8Weeks(page);
  const scroller = page.locator('main');
  const row = page.getByRole('link', { name: /^Chest\s*8\.5$/ });
  await row.evaluate((link) => link.scrollIntoView({ block: 'center' }));
  // The control stays on screen while the page scrolls.
  await expect(page.getByRole('radiogroup', { name: 'Weeks' })).toBeInViewport({ ratio: 1 });
  const left = await scroller.evaluate((main) => main.scrollTop);
  expect(left).toBeGreaterThan(100);

  await row.click();
  await expect(page).toHaveURL(/\/levels\/muscles\/chest\?weeks=8$/);
  await expect(page.getByText('8.5 sets a week on average · 3 so far this week')).toBeVisible();
  await expect(page.getByRole('radio', { name: '8 weeks' })).toBeChecked();
  await expect(page.getByRole('img', { name: /^Chest sets a week\./ })).toHaveAccessibleName(
    'Chest sets a week. 26 Oct: 0, 2 Nov: 40, 9 Nov: 0, 16 Nov: 0, 23 Nov: 0, 30 Nov: 0, 7 Dec: 0, 14 Dec: 28, this week so far: 3. Average 8.5.',
  );
  // 5 and 3.5 add up to 8.5.
  await expect(page.locator('a[href^="/exercises/"]')).toHaveText([
    /^Barbell Bench Press\s*5$/,
    /^Incline Barbell Bench Press\s*3\.5$/,
  ]);

  await page.locator('a[href^="/exercises/"]').first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Barbell Bench Press' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Progress' })).toHaveAttribute('aria-selected', 'true');

  await back(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Chest' })).toBeVisible();
  await back(page);
  await expect(page.getByRole('radio', { name: '8 weeks' })).toBeChecked();
  await expect.poll(() => scroller.evaluate((main) => main.scrollTop)).toBe(left);
});

test('a tap on a day without a workout selects the nearest workout day of that year, and its row opens the workout', async ({
  page,
}) => {
  await page.clock.setFixedTime(NOW);
  await page.goto('/workout');
  await page.getByRole('heading', { name: 'Workout', exact: true }).waitFor();
  await seedWorkouts(page, [
    { day: '2025-12-30', sets: { 'barbell-bench-press': 1 } },
    { day: '2026-02-10', sets: { 'barbell-bench-press': 2 } },
    { day: '2026-12-08', sets: { 'barbell-bench-press': 3 } },
    { day: '2026-12-15', sets: { 'barbell-bench-press': 4 } },
    { day: '2026-12-22', sets: { 'barbell-bench-press': 5 } },
  ]);
  await page.goto('/levels');
  const grid = page.getByRole('img', { name: /^Workout days in 2026: 4\./ });
  await expect(grid).toBeVisible();
  const rows = page.locator('a[href^="/workouts/"]');
  await expect(rows).toHaveText([/Tue 22 Dec · 5 sets$/]);

  const tap = async (day: string) => {
    const square = grid.locator(`[data-day="${day}"]`);
    await square.evaluate((node) => node.scrollIntoView({ block: 'center' }));
    const box = (await square.boundingBox())!;
    const at = [box.x + box.width / 2, box.y + box.height / 2] as const;
    if ((page.viewportSize()?.width ?? 0) <= 400) await page.touchscreen.tap(...at);
    else await page.mouse.click(...at);
  };
  const outlined = () =>
    page.locator('[data-day]').evaluateAll((squares) =>
      squares
        .filter((square) => getComputedStyle(square).stroke !== 'none')
        .map((square) => square.getAttribute('data-day')),
    );
  expect(await outlined()).toEqual([]);
  // 30 December 2025 is nearer, but it is not in the year shown.
  await tap('2026-01-01');
  await expect(rows).toHaveText([/Tue 10 Feb · 2 sets$/]);
  expect(await outlined()).toEqual(['2026-02-10']);
  // Another year drops the selection, there and on the way back.
  await page.getByRole('button', { name: 'Previous year' }).click();
  await expect(rows).toHaveText([/Tue 30 Dec · 1 set$/]);
  await page.getByRole('button', { name: 'Next year' }).click();
  await expect(rows).toHaveText([/Tue 22 Dec · 5 sets$/]);
  expect(await outlined()).toEqual([]);
  await tap('2026-12-13');
  await expect(rows).toHaveText([/Tue 15 Dec · 4 sets$/]);
  await tap('2026-12-10');
  await expect(rows).toHaveText([/Tue 8 Dec · 3 sets$/]);

  await rows.click();
  await expect(page).toHaveURL(/\/workouts\/2026-12-08$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Workout' })).toBeVisible();
});
