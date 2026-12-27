import { expect, test } from '@playwright/test';
import { seedHistory } from './history-helpers';
import { goOffline, seedActiveProgram } from './workout-loop-helpers';

// Runs against `vite preview` of the prod build (offline-chrome project).
test("the workout e1RM goes from last session's value to today's change while offline", async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await goOffline(page, context);
  // 60 kg x 10 at RIR 1: e1RM 82.0.
  await seedHistory(page, [
    {
      id: 'w1',
      name: 'Push A',
      startedAt: Date.now() - 3 * 86_400_000,
      exerciseId: 'barbell-bench-press',
    },
  ]);
  await seedActiveProgram(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Start workout' }).click();
  await expect(page).toHaveURL(/\/session$/);
  await expect(page.getByText('e1RM 82.0 kg, last session')).toBeAttached();

  const pad = page.getByRole('group', { name: 'Number pad' });
  await page.getByRole('button', { name: 'Set 1 weight in kilograms' }).click();
  await pad.getByRole('button', { name: '6', exact: true }).click();
  await pad.getByRole('button', { name: '5', exact: true }).click();
  await pad.getByRole('button', { name: 'Next', exact: true }).click();
  await pad.getByRole('button', { name: '8', exact: true }).click();
  await page.getByRole('button', { name: 'Hide keypad' }).click();
  await page.getByRole('checkbox', { name: 'Mark set 1 done' }).click();
  // 65 kg x 8 at RIR 0: e1RM 82.3.
  await expect(page.getByText('e1RM 82.3 kg, up 0.3 kg from last session')).toBeAttached();
});
