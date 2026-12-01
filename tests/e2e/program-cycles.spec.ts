import { expect, test } from '@playwright/test';
import { doneFromSummary, seedActiveProgram } from './workout-loop-helpers';

test('PROG-6 accept: finishing the pass counts a cycle; the target opens completion and Home shows the banner until Keep going', async ({
  page,
}) => {
  test.setTimeout(90_000);
  // Push is already done this pass, so finishing Pull completes it. Target: 1 cycle.
  await seedActiveProgram(page, {
    name: 'Cycles',
    days: [
      { name: 'Push', exercises: ['barbell-bench-press'] },
      { name: 'Pull', exercises: ['pull-up'] },
    ],
    doneDays: ['Push'],
    targetCycleCount: 1,
  });
  await expect(page.getByText('Cycle 1 of 1')).toBeVisible();

  // Finish Pull, the pass's last workout.
  await page.getByRole('main').getByRole('link', { name: /Pull/ }).click();
  await page.getByRole('button', { name: 'Start workout' }).click();
  await expect(page).toHaveURL(/\/session$/);
  await page.getByRole('button', { name: 'Workout menu' }).click();
  await page.getByRole('button', { name: 'Finish workout' }).click();
  await page
    .getByRole('dialog', { name: /Finish with \d+ sets? not done\?/ })
    .getByRole('button', { name: 'Finish workout' })
    .click();

  // Crossing the target opens the completion page; Close lands on the workout summary.
  await expect(page).toHaveURL(/\/programs\/[^/]+\/complete$/);
  await expect(page.getByRole('heading', { name: '1 cycle. Done.' })).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await doneFromSummary(page);

  // Home shows the banner while the program stays complete, also after a reload.
  const banner = page.getByRole('region', { name: 'Program complete' });
  await expect(banner).toContainText('1 cycle done.');
  await page.reload();
  await expect(banner).toContainText('1 cycle done.');
  await expect(page).toHaveURL(/\/$/);

  // Keep going clears the target: the banner goes and counting continues in cycle 2.
  await banner.getByRole('button', { name: 'Options' }).click();
  await page.getByRole('button', { name: 'Keep going · Cycle 2' }).click();
  await expect(banner).toHaveCount(0);
  await page.getByRole('link', { name: 'Workout', exact: true }).click();
  await expect(page.getByText('Cycle 2', { exact: true })).toBeVisible();
});
