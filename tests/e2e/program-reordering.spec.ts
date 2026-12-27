import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { drag } from './drag-helpers';
import { seedActiveProgram } from './program-rotation-helpers';

const DAYS = [
  { name: 'Push A', exercises: ['barbell-bench-press'] },
  { name: 'Pull A', exercises: ['pull-up', 'bent-over-barbell-row', 'face-pull'] },
  { name: 'Legs A', exercises: ['barbell-squat'] },
  { name: 'Rest', exercises: [] },
];

/** Saves the editor, reloads the app and reopens the program. */
async function saveReloadReopen(page: Page) {
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Active Program' })).toBeVisible();
  await page.reload();
  await page.getByRole('link', { name: /Push Pull Legs/ }).click();
  await expect(page.getByRole('tablist', { name: 'Days' })).toBeVisible();
}

test('dragging Day 3 to Day 1 in Day order keeps the new order after a reload', async ({ page }) => {
  // The sheet slides in; without motion the handles sit still before the drag.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await seedActiveProgram(page, { days: DAYS });
  await page.getByRole('link', { name: /Push Pull Legs/ }).click();
  await page.getByRole('button', { name: 'Program settings' }).click();
  await page.getByRole('button', { name: /^Day order/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Day order' });
  await expect(sheet).toBeVisible();

  await drag(page, sheet.getByRole('button', { name: 'Drag Legs A' }), sheet.getByRole('button', { name: 'Drag Push A' }));
  await expect(sheet.getByRole('button', { name: /^Drag / })).toHaveText(['Legs A', 'Push A', 'Pull A', 'Rest']);
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden();

  await saveReloadReopen(page);
  await expect(page.getByRole('tablist', { name: 'Days' }).getByRole('tab')).toHaveText([
    'Legs A',
    'Push A',
    'Pull A',
    'Rest',
  ]);
});

test('dragging an exercise to the top in Re-order keeps the new order after a reload', async ({ page }) => {
  // The sheet slides in; without motion the handles sit still before the drag.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await seedActiveProgram(page, { days: DAYS });
  await page.getByRole('link', { name: /Push Pull Legs/ }).click();
  await page.getByRole('tab', { name: 'Pull A' }).click();
  await page.getByRole('button', { name: 'Re-order' }).click();
  const sheet = page.getByRole('dialog', { name: 'Re-order exercises' });
  await expect(sheet).toBeVisible();

  await drag(page, sheet.getByRole('button', { name: 'Drag Face Pull' }), sheet.getByRole('button', { name: 'Drag Pull-Up' }));
  await expect(sheet.getByRole('listitem')).toHaveText([/^Face Pull/, /^Pull-Up/, /^Bent Over Barbell Row/]);
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden();

  await saveReloadReopen(page);
  await page.getByRole('tab', { name: 'Pull A' }).click();
  await expect(page.getByRole('button', { name: /^Configure / })).toHaveText([
    /^Face Pull/,
    /^Pull-Up/,
    /^Bent Over Barbell Row/,
  ]);
});
