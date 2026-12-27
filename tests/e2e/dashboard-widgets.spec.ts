import { expect, test, type Page } from '@playwright/test';
import { NOW, seedWorkouts } from './levels-helpers';

// Enough exercises that every Levels section can scroll up to the weeks control.
const EXERCISES = [
  'barbell-bench-press', 'barbell-squat', 'barbell-curl', 'barbell-deadlift', 'barbell-shrug',
  'cable-lateral-raise', 'arnold-dumbbell-press', 'incline-barbell-bench-press', 'bent-over-barbell-row',
  'pull-up', 'chin-up', 'incline-dumbbell-press', 'face-pull', 'barbell-glute-bridge', 'ab-roller',
  'alternate-hammer-curl',
];

const scrollTop = (page: Page) => page.locator('main').evaluate((main) => main.scrollTop);

/** Pixels from the bottom of the sticky weeks control to the top of the section's heading text. */
const belowControl = (page: Page, title: string) =>
  page.evaluate((name) => {
    const heading = [...document.querySelectorAll('h2')].find((h2) => h2.firstChild?.textContent === name);
    const control = document.querySelector('[role="radiogroup"][aria-label="Weeks"]');
    if (!heading || !control) return null;
    const text = document.createRange();
    text.selectNodeContents(heading.firstChild!);
    return text.getBoundingClientRect().top - control.getBoundingClientRect().bottom;
  }, title);

test('titles open their Levels section, a record row opens its workout, and Back returns to the same place', async ({
  page,
}) => {
  // A cold dev server takes about 10 seconds to serve the first page.
  test.setTimeout(120_000);
  await page.clock.setFixedTime(NOW);
  await page.goto('/workout');
  await page.getByRole('heading', { name: 'Workout', exact: true }).waitFor();
  await seedWorkouts(page, [
    { day: '2026-11-03', sets: Object.fromEntries(EXERCISES.map((id) => [id, 1])) },
    { day: '2026-12-08', sets: { 'barbell-squat': 1, 'barbell-curl': 1 }, weight: 30 },
    { day: '2026-12-15', sets: { 'barbell-bench-press': 1 }, weight: 40 },
  ]);
  await page.goto('/');

  for (const { widget, url, section, weeks } of [
    { widget: 'Consistency', url: /\/levels#consistency$/, section: 'Consistency', weeks: '4 weeks' },
    { widget: 'Weekly volume', url: /\/levels\?weeks=8#volume$/, section: 'Volume', weeks: '8 weeks' },
    { widget: 'Recent records', url: /\/levels#exercises$/, section: 'Exercises', weeks: '4 weeks' },
  ]) {
    await test.step(widget, async () => {
      const title = page.getByRole('link', { name: widget, exact: true });
      await expect(title).toBeVisible();
      await title.evaluate((link) => link.scrollIntoView({ block: 'center' }));
      const left = await scrollTop(page);
      await title.click();

      await expect(page).toHaveURL(url);
      await expect(page.getByRole('radio', { name: weeks })).toBeChecked();
      // Right under the control: not hidden behind it, and not further down the page.
      await expect.poll(() => belowControl(page, section)).toBeGreaterThanOrEqual(0);
      expect(await belowControl(page, section)).toBeLessThan(60);

      await page.goBack();
      await expect(title).toBeVisible();
      await expect.poll(() => scrollTop(page)).toBe(left);
    });
  }

  const row = page.locator('a[href="/workouts/2026-12-15"]');
  await page.locator('main').evaluate((main) => main.scrollTo(0, main.scrollHeight));
  const left = await scrollTop(page);
  expect(left).toBeGreaterThan(50);
  await row.click();
  await expect(page).toHaveURL(/\/workouts\/2026-12-15$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Workout' })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(row).toBeVisible();
  await expect.poll(() => scrollTop(page)).toBe(left);
});
