import { expect, test } from '@playwright/test';
import { seedActiveProgram } from './workout-loop-helpers';

test('warm-ups sit above the working sets, leave the table when checked, and Uncheck puts one back', async ({
  page,
}) => {
  await seedActiveProgram(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Start workout' }).click();
  await expect(page).toHaveURL(/\/session$/);

  // The Settings default (2) warm-ups come first, then the working sets.
  const table = page.getByRole('table', { name: 'Sets' });
  const rowNames = () =>
    table
      .getByRole('row')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute('aria-label')).filter(Boolean));
  await expect.poll(rowNames).toEqual(['Warm-up 1', 'Warm-up 2', 'Set 1', 'Set 2', 'Set 3']);
  await expect(page.getByRole('button', { name: 'Warm Up 0/2' })).toBeVisible();

  // Checking W1 removes it from the table; W2 keeps its number.
  await page.getByRole('checkbox', { name: 'Mark warm-up 1 done' }).click();
  await expect.poll(rowNames).toEqual(['Warm-up 2', 'Set 1', 'Set 2', 'Set 3']);
  await page.getByRole('button', { name: 'Warm Up 1/2' }).click();

  // The drawer lists it; Uncheck returns it to the table.
  const drawer = page.getByRole('dialog', { name: 'Warm-up sets' });
  await drawer.getByRole('button', { name: 'Uncheck warm-up 1' }).click();
  await expect(drawer.getByText('No warm-ups checked yet.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(rowNames).toEqual(['Warm-up 1', 'Warm-up 2', 'Set 1', 'Set 2', 'Set 3']);
  await expect(page.getByRole('button', { name: 'Warm Up 0/2' })).toBeVisible();
});
