import { expect, test } from '@playwright/test';
import { openHistory, seedHistory } from './history-helpers';
import { goOffline } from './workout-loop-helpers';

// Runs against `vite preview` of the prod build (offline-chrome project).
test('History opens from the Workout tab, opens a workout and leads back while offline', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await goOffline(page, context);
  await seedHistory(page, [
    {
      id: 'w1',
      name: 'Offline Push',
      startedAt: new Date(2026, 11, 20, 18).getTime(),
      exerciseId: 'barbell-bench-press',
    },
  ]);

  await page.getByRole('link', { name: 'Workout', exact: true }).click();
  await openHistory(page);
  await expect(page).toHaveURL(/\/history$/);
  await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();

  await page.getByRole('link', { name: /Offline Push/ }).click();
  await expect(page).toHaveURL(/\/workouts\/w1$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Offline Push' })).toBeVisible();

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/\/workout$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Workout' })).toBeVisible();
});
