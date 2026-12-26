import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { seedActiveProgram } from './program-rotation-helpers';

const DAYS = [
  { name: 'Push A', exercises: ['barbell-bench-press'] },
  { name: 'Pull A', exercises: ['pull-up', 'bent-over-barbell-row', 'face-pull'] },
  { name: 'Legs A', exercises: ['barbell-squat'] },
  { name: 'Rest', exercises: [] },
];

const centre = async (locator: Locator) => {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/**
 * Drags `handle` onto `target`. On a touch project (S23 Ultra) the drag is
 * real touch input through CDP, so it exercises the same pointer path as a
 * finger; elsewhere it is a mouse drag.
 */
async function drag(page: Page, handle: Locator, target: Locator) {
  const from = await centre(handle);
  const to = await centre(target);
  const steps = 12;
  const at = (i: number) => ({ x: from.x, y: from.y + ((to.y - from.y) * i) / steps });
  if (test.info().project.use.hasTouch) {
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', point?: { x: number; y: number }) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
    await touch('touchStart', from);
    for (let i = 1; i <= steps; i++) await touch('touchMove', at(i));
    await touch('touchEnd');
  } else {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= steps; i++) await page.mouse.move(at(i).x, at(i).y);
    await page.mouse.up();
  }
  // dnd-kit swallows every click for 50 ms after a drop. An in-page timer queues
  // behind its own, so the next click lands even on a busy machine.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
}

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
