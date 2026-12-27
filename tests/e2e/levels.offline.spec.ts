import { expect, test } from '@playwright/test';
import { NOW, seedWorkouts } from './levels-helpers';
import { goOffline } from './workout-loop-helpers';

// Runs against `vite preview` of the prod build (offline-chrome project).
test('Levels and a muscle page open offline with their weekly bars and the year grid drawn', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.clock.setFixedTime(NOW);
  await goOffline(page, context);
  // Two complete weeks and the current one, so three bars.
  await seedWorkouts(page, [
    { day: '2026-12-08', sets: { 'barbell-bench-press': 4, 'barbell-curl': 2 } },
    { day: '2026-12-15', sets: { 'barbell-bench-press': 6 } },
    { day: '2026-12-22', sets: { 'barbell-bench-press': 3 } },
  ]);

  for (const { path, name, average } of [
    {
      path: '/levels',
      name: 'Working sets a week. 7 Dec: 6, 14 Dec: 6, this week so far: 3. Average 6.',
      average: 'Average 6',
    },
    {
      path: '/levels/muscles/chest',
      name: 'Chest sets a week. 7 Dec: 4, 14 Dec: 6, this week so far: 3. Average 5.',
      average: 'Average 5',
    },
  ]) {
    await test.step(path, async () => {
      await page.goto(path);
      const chart = page.getByRole('img', { name: /sets a week\./ });
      await expect(chart).toHaveAccessibleName(name);
      await expect(chart.getByText('Now', { exact: true })).toBeVisible();
      await expect(chart.getByText(average, { exact: true })).toBeVisible();
      const bars = chart.locator('.recharts-bar-rectangle path');
      await expect(bars).toHaveCount(3);
      // The current week is drawn in its own, lighter colour.
      const fills = await bars.evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).fill));
      expect(fills[0]).toBe(fills[1]);
      expect(fills[2]).not.toBe(fills[0]);
    });
  }

  await test.step('year grid', async () => {
    await page.goto('/levels');
    const grid = page.getByRole('img', { name: /^Workout days in 2026: 3\./ });
    await expect(grid).toBeVisible();
    // One colour for the workout days, one grey for every other day, future ones included.
    const colours = await grid.locator('[data-day]').evaluateAll((squares) => {
      const fills = (trained: boolean) => [
        ...new Set(
          squares
            .filter((square) => square.hasAttribute('data-trained') === trained)
            .map((square) => getComputedStyle(square).fill),
        ),
      ];
      return { trained: fills(true), other: fills(false) };
    });
    expect(colours.trained).toHaveLength(1);
    expect(colours.other).toHaveLength(1);
    expect(colours.trained).not.toEqual(colours.other);
  });
});
