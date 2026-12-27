import { expect, test, type Page } from '@playwright/test';
import { dots, seedBenchSessions, type BenchSession } from './exercise-progress-helpers';

// Only a real browser draws the plots, so printed values and taps are proven here.

const MODES = { e1rm: 'e1RM', all: 'All sets', volume: 'Volume' };

async function openChart(page: Page, mode: keyof typeof MODES, sessions: BenchSession[]) {
  await page.goto('/workout');
  await page.getByRole('heading', { name: 'Workout', exact: true }).waitFor();
  await seedBenchSessions(page, sessions);
  await page.goto(`/exercises/db/barbell-bench-press?tab=progress&mode=${mode}`);
  await expect(page.getByRole('radio', { name: MODES[mode] })).toBeChecked();
  const plot = page.getByRole('tabpanel').getByRole('img');
  await plot.scrollIntoViewIfNeeded();
  await expect(dots(plot).first()).toBeVisible();
  return plot;
}

/** A finger on the phone project, a click on desktop. */
async function tap(page: Page, x: number, y: number) {
  if ((page.viewportSize()?.width ?? 0) <= 400) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}

test('e1RM prints only the first, best and latest values, and a tap on another session shows its own', async ({
  page,
}) => {
  // e1RM 120, 126, 138, 132 and 129.6 kg.
  const sessions = [
    { day: 0, weight: 100, reps: 5 },
    { day: 9, weight: 105, reps: 5 },
    { day: 20, weight: 115, reps: 5 },
    { day: 30, weight: 110, reps: 5 },
    { day: 40, weight: 108, reps: 5 },
  ];
  const plot = await openChart(page, 'e1rm', sessions);
  for (const printed of ['120.0', '138.0', '129.6']) {
    await expect(plot.getByText(printed, { exact: true })).toHaveCount(1);
  }
  for (const other of ['126.0', '132.0']) {
    await expect(plot.getByText(other, { exact: true })).toHaveCount(0);
  }

  const tip = page.getByRole('tabpanel').getByText('e1RM 126.0 kg', { exact: true });
  await expect(tip).toHaveCount(0);
  // The line runs from the first session to the last on a time scale: session 2 is 9/40 along.
  const line = (await plot.locator('path.recharts-line-curve').boundingBox())!;
  await tap(page, line.x + (line.width * 9) / 40, line.y + line.height / 2);
  await expect(tip).toBeVisible();
});

test('All sets shows the set of the dot nearest to the tap, even with a close neighbour', async ({ page }) => {
  // Days 9 and 10 share a weight, so their dots sit side by side, about 14px apart on the phone.
  const plot = await openChart(page, 'all', [
    { day: 0, weight: 90, reps: 8 },
    { day: 9, weight: 100, reps: 5 },
    { day: 10, weight: 100, reps: 6 },
    { day: 20, weight: 110, reps: 4 },
  ]);
  await expect(dots(plot)).toHaveCount(4);
  const centers = await dots(plot).evaluateAll((nodes) =>
    nodes
      .map((node) => node.getBoundingClientRect())
      .map((box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 }))
      .sort((a, b) => a.x - b.x),
  );
  const [, left, right] = centers;

  const panel = page.getByRole('tabpanel');
  const leftSet = panel.getByText('100 kg × 5 · RIR 1', { exact: true });
  const rightSet = panel.getByText('100 kg × 6 · RIR 1', { exact: true });
  for (const { x, shown, hidden } of [
    { x: left.x, shown: leftSet, hidden: rightSet },
    { x: right.x, shown: rightSet, hidden: leftSet },
    { x: left.x + 5, shown: leftSet, hidden: rightSet },
    { x: right.x - 5, shown: rightSet, hidden: leftSet },
  ]) {
    await tap(page, x, left.y);
    await expect(shown).toBeVisible();
    await expect(hidden).toHaveCount(0);
  }
});

test('a bodyweight exercise is plotted by reps in All sets and Volume', async ({ page }) => {
  // By weight, both sessions would sit at 0 and the dots would be level.
  const plot = await openChart(page, 'all', [
    { day: 0, weight: 0, reps: 8 },
    { day: 7, weight: 0, reps: 12 },
  ]);
  for (const mode of ['All sets', 'Volume']) {
    await page.getByRole('radio', { name: mode }).click();
    await expect(page.getByRole('radio', { name: mode })).toBeChecked();
    await expect(plot).toHaveAccessibleName(/reps/);
    await expect(dots(plot)).toHaveCount(2);
    // Polled: the dots have no size until the chart is laid out.
    await expect
      .poll(() =>
        dots(plot).evaluateAll((nodes) => {
          const [eight, twelve] = nodes.map((node) => node.getBoundingClientRect()).sort((a, b) => a.x - b.x);
          return eight.y - twelve.y;
        }),
      )
      .toBeGreaterThan(40);
  }
});

test('the value axis of each new chart is in pounds when the unit is lb', async ({ page }) => {
  await page.goto('/more/settings');
  const pounds = page.getByRole('radiogroup', { name: 'Units' }).getByRole('radio', { name: 'lb' });
  await pounds.click();
  await expect(pounds).toBeChecked();
  const plot = await openChart(page, 'e1rm', [
    { day: 0, weight: 100, reps: 5 },
    { day: 7, weight: 110, reps: 5 },
  ]);
  // Lowest and highest value of each mode in lb. An axis in kg ends far below the lowest.
  for (const [mode, low, high] of [
    ['e1RM', 264.6, 291],
    ['All sets', 220.5, 242.5],
    ['Volume', 1102, 1213],
  ] as const) {
    await page.getByRole('radio', { name: mode }).click();
    await expect(page.getByRole('radio', { name: mode })).toBeChecked();
    const ends = async () => {
      const labels = await plot.locator('.recharts-yAxis-tick-labels text').allTextContents();
      const ticks = labels.map((label) => Number(label.replaceAll(',', '')));
      return { bottomFits: Math.min(...ticks) <= low, topFits: Math.max(...ticks) >= high };
    };
    await expect.poll(ends).toEqual({ bottomFits: true, topFits: true });
  }
});
