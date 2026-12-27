import { expect, test } from '@playwright/test';
import { typeCell } from './edit-past-workouts-helpers';
import { dots, seedBenchSessions } from './exercise-progress-helpers';
import { goOffline } from './workout-loop-helpers';

// Runs against `vite preview` of the prod build (offline-chrome project).
test('the e1RM, All sets and Volume charts draw while offline and follow an edited set', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await goOffline(page, context);
  const [, latest] = await seedBenchSessions(page, [
    { day: 0, weight: 100, reps: 5 },
    { day: 7, weight: 110, reps: 5 },
  ]);
  const plot = page.getByRole('tabpanel').getByRole('img');
  const line = plot.locator('path.recharts-line-curve');
  const open = async (mode: string, name: string) => {
    await page.goto(`/exercises/db/barbell-bench-press?tab=progress&mode=${mode}`);
    await expect(page.getByRole('radio', { name })).toBeChecked();
  };

  await open('e1rm', 'e1RM');
  await expect(line).toHaveCount(1);
  await expect(plot).toHaveAccessibleName(/\b132\.0\b/);
  await open('all', 'All sets');
  await expect(dots(plot)).toHaveCount(2);
  await expect(plot).toHaveAccessibleName(/\b110\b/);
  await open('volume', 'Volume');
  await expect(line).toHaveCount(1);
  await expect(plot).toHaveAccessibleName(/\b550\b/);

  await page.goto(`/workouts/${latest}/edit`);
  await typeCell(page, 'Set 1 weight in kilograms', ['1', '2', '0']);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/workouts\/[^/]+$/);

  await open('e1rm', 'e1RM');
  await expect(plot).toHaveAccessibleName(/\b144\.0\b/);
  await open('all', 'All sets');
  await expect(plot).toHaveAccessibleName(/\b120\b/);
  await open('volume', 'Volume');
  await expect(plot).toHaveAccessibleName(/\b600\b/);
});
