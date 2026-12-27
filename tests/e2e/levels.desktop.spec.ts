import { expect, test } from '@playwright/test';
import { NOW, seedWorkouts } from './levels-helpers';

// Desktop project only, at phone width. Headless Chromium hides scrollbars, and touch emulation draws them
// over the page; a real one takes width from the page, which once pushed the year grid out of its card.
test.use({
  viewport: { width: 360, height: 800 },
  launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] },
});

test('at 360px with a visible scrollbar the year grid and its months stay centred inside the card', async ({
  page,
}) => {
  await page.clock.setFixedTime(NOW);
  await page.goto('/workout');
  await page.getByRole('heading', { name: 'Workout', exact: true }).waitFor();
  await seedWorkouts(page, [{ day: '2026-12-15', sets: { 'barbell-bench-press': 3 } }]);
  await page.goto('/levels');
  const grid = page.getByRole('img', { name: /^Workout days in 2026: 1\./ });
  await expect(grid).toBeVisible();

  const layout = await grid.evaluate((svg) => {
    let card = svg.parentElement!;
    while (parseFloat(getComputedStyle(card).borderLeftWidth) === 0) card = card.parentElement!;
    const squares = [...svg.querySelectorAll('[data-day]')].map((square) => square.getBoundingClientRect());
    const months = [...card.querySelectorAll('*')]
      .filter((node) => /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$/.test(node.textContent ?? ''))
      .map((node) => ({ name: node.textContent, box: node.getBoundingClientRect() }));
    const { left, right } = card.getBoundingClientRect();
    const main = document.querySelector('main')!;
    return {
      scrollbar: main.offsetWidth - main.clientWidth,
      overflow: [main, document.documentElement].map((node) => node.scrollWidth - node.clientWidth),
      spaceLeft: Math.min(...squares.map((box) => box.left)) - left,
      spaceRight: right - Math.max(...squares.map((box) => box.right)),
      months: months.map((month) => month.name),
      monthsInside: months.every(({ box }) => box.left >= left && box.right <= right),
      monthsBelow:
        Math.min(...months.map(({ box }) => box.top)) >= Math.max(...squares.map((box) => box.bottom)),
    };
  });
  expect(layout.scrollbar, 'width taken by the scrollbar').toBeGreaterThan(0);
  expect(layout.overflow).toEqual([0, 0]);
  expect(layout.spaceLeft).toBeGreaterThan(0);
  expect(Math.abs(layout.spaceLeft - layout.spaceRight)).toBeLessThanOrEqual(1);
  expect(layout.months).toEqual([
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ]);
  expect(layout.monthsInside).toBe(true);
  expect(layout.monthsBelow).toBe(true);
});
