import { expect, test, type Locator } from '@playwright/test';
import { seedBenchSessions } from './exercise-progress-helpers';

// Desktop project only. Headless Chromium hides scrollbars; a real one takes width on the right of the
// scroll region, which must not push the content off the column.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

test('the title, tabs and content of every tab share one centred column of at most 672px', async ({ page }) => {
  await page.goto('/workout');
  await page.getByRole('heading', { name: 'Workout', exact: true }).waitFor();
  await seedBenchSessions(page, [
    { day: 0, weight: 100, reps: 5 },
    { day: 7, weight: 110, reps: 5 },
  ]);
  const edges = async (locator: Locator) => {
    const box = (await locator.boundingBox())!;
    return { left: box.x, right: box.x + box.width };
  };
  const panel = page.getByRole('tabpanel');
  // One block of each tab that fills the column, and its own side padding.
  for (const { tab, block, padding } of [
    { tab: 'info', block: panel.getByRole('heading', { name: 'Instructions' }), padding: 0 },
    { tab: 'history', block: panel.getByRole('link', { name: /^Open workout, / }).first(), padding: 0 },
    { tab: 'progress', block: panel.getByRole('radiogroup'), padding: 16 },
  ]) {
    await page.goto(`/exercises/db/barbell-bench-press?tab=${tab}`);
    await expect(block).toBeVisible();
    const windowWidth = page.viewportSize()!.width;
    const column = { left: (windowWidth - 672) / 2, right: (windowWidth + 672) / 2 };
    for (const [name, locator, inset] of [
      ['title', page.getByRole('heading', { level: 1 }), 16],
      ['tabs', page.getByRole('tablist'), 0],
      ['content', block, padding],
    ] as const) {
      const { left, right } = await edges(locator);
      expect(Math.abs(left - inset - column.left), `${tab}: left edge of the ${name}`).toBeLessThanOrEqual(1);
      expect(Math.abs(right + inset - column.right), `${tab}: right edge of the ${name}`).toBeLessThanOrEqual(1);
    }
  }
});
