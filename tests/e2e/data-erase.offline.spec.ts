import { expect, test } from '@playwright/test';
import { goOffline, readStore, seedActiveProgram } from './workout-loop-helpers';

const USER_STORES = [
  'customExercises',
  'exerciseMeta',
  'programs',
  'programDays',
  'programExercises',
  'workouts',
  'workoutExercises',
  'sets',
  'bodyMetrics',
  'photos',
];

// Runs against `vite preview` of the prod build (offline-chrome project). Only a
// real browser can reload the page, so this is where a successful erase is proven.
test('Erase all data restarts the app empty while offline, even during a workout', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await goOffline(page, context);
  await seedActiveProgram(page);
  await page.evaluate(() => localStorage.setItem('unrelated', 'keep me'));

  await page.goto('/more/settings');
  await page
    .getByRole('radiogroup', { name: 'Theme' })
    .getByRole('radio', { name: 'Dark' })
    .click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);

  await page.goto('/');
  await page.getByRole('button', { name: 'Start workout' }).click();
  await expect(page).toHaveURL(/\/session$/);
  await expect.poll(async () => (await readStore(page, 'sets')).length).toBeGreaterThan(0);

  await page.goto('/more/data');
  const workoutBar = page.getByRole('link', { name: /^Open workout, / });
  await expect(workoutBar).toBeVisible();

  const eraseRow = page.getByRole('button', { name: 'Erase all data' });
  await expect(eraseRow).toBeVisible();
  await eraseRow.click();
  await page
    .getByRole('dialog', { name: 'Erase all data?' })
    .getByRole('button', { name: 'Continue' })
    .click();
  const step2 = page.getByRole('dialog', { name: 'Type ERASE to confirm' });
  await step2.getByRole('textbox', { name: 'Type ERASE' }).fill('ERASE');
  const reloaded = page.waitForEvent('load');
  await step2.getByRole('button', { name: 'Erase everything' }).click();
  await reloaded;

  // The card shows once the new settings row is stored.
  await expect(page.getByText('Never', { exact: true })).toBeVisible();
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);

  for (const store of USER_STORES) {
    expect(await readStore(page, store), store).toEqual([]);
  }
  expect(await readStore(page, 'settings')).toEqual([
    {
      id: 'settings',
      createdAt: expect.any(Number),
      updatedAt: expect.any(Number),
      deletedAt: null,
      defaultRir: 0,
      defaultRestSeconds: 180,
      defaultWarmupSetCount: 2,
      unit: 'kg',
      theme: 'system',
      weekStartsOn: 'mon',
      dashboardWidgets: [],
      backup: {},
      sync: { autoSyncEnabled: false, lastPulledAt: {} },
      device: { generation: expect.any(String), revision: 0 },
    },
  ]);
  expect(
    (await readStore(page, 'syncState')).map(({ table, recordId }) => ({ table, recordId })),
  ).toEqual([{ table: 'settings', recordId: 'settings' }]);
  expect(await page.evaluate(() => localStorage.getItem('unrelated'))).toBe('keep me');

  await page.getByRole('link', { name: 'Dashboard' }).click();
  await expect(page.getByText('No active program')).toBeVisible();
  await expect(workoutBar).toHaveCount(0);
});
