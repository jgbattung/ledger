import { expect, test } from '@playwright/test';
import { fillAllSets, seedActiveProgram } from './workout-loop-helpers';

test('the set table keeps its position at 360px when the e1RM appears beside a long name', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 360, height: 800 });
  // One line at full width, two lines beside the readout.
  await seedActiveProgram(page, {
    days: [{ name: 'Push A', exercises: ['close-grip-barbell-bench-press'] }],
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Start workout' }).click();
  await expect(page).toHaveURL(/\/session$/);
  const table = page.getByRole('table', { name: 'Sets' });
  await expect(table).toBeVisible();
  await fillAllSets(page, { reps: 5, weight: 60 });
  await expect(
    page.getByRole('heading', { level: 2, name: 'Close-Grip Barbell Bench Press' }),
  ).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Mark set 1 done' })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByText(/^e1RM \d/)).toHaveCount(0);
  const before = (await table.boundingBox())!;

  await page.getByRole('checkbox', { name: 'Mark set 1 done' }).click();
  await expect(page.getByText('e1RM 70.0 kg, first time')).toBeAttached();
  const after = (await table.boundingBox())!;
  expect(after.y).toBe(before.y);
});
