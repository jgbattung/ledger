import { expect, test, type Page } from '@playwright/test';
import { drag } from './drag-helpers';
import { readStore } from './workout-loop-helpers';

const icon = (page: Page) => page.getByRole('button', { name: 'Customize dashboard' });
const done = (page: Page) => page.getByRole('button', { name: 'Done', exact: true });

/** The Dashboard, opened from the Workout tab, so Workout is the entry behind it. */
async function openDashboard(page: Page) {
  await page.goto('/workout');
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(icon(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  // A cold dev server takes about 10 seconds to serve the first page.
  test.setTimeout(120_000);
  // Sheets slide in; without motion they sit still at once.
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('dragging a widget to the top keeps the new order after a reload', async ({ page }) => {
  await openDashboard(page);
  await icon(page).click();
  const handles = page.getByRole('button', { name: /^Drag / });
  await expect(handles).toHaveCount(3);

  await drag(
    page,
    page.getByRole('button', { name: 'Drag Recent records' }),
    page.getByRole('button', { name: 'Drag Consistency' }),
  );
  await expect
    .poll(async () => (await readStore<{ dashboardWidgets: unknown[] }>(page, 'settings'))[0].dashboardWidgets)
    .toEqual([{ type: 'records' }, { type: 'consistency' }, { type: 'volume' }]);

  await page.goto('/');
  await page.reload();
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    'Recent records',
    'Consistency',
    'Weekly volume',
  ]);
});

for (const { way, leave } of [
  { way: 'Done', leave: (page: Page) => done(page).click() },
  { way: 'Back', leave: (page: Page) => page.goBack() },
]) {
  test(`${way} leaves Customize for the Dashboard, and one more Back does not reopen it`, async ({ page }) => {
    await openDashboard(page);
    await icon(page).click();
    await expect(done(page)).toBeVisible();

    await leave(page);
    await expect(icon(page)).toBeVisible();
    await expect(done(page)).toBeHidden();
    await expect(page).toHaveURL(/\/$/);

    await page.goBack();
    await expect(page).toHaveURL(/\/workout$/);
  });
}

test('after Back with the Add widget sheet open, the icon opens Customize without a sheet', async ({ page }) => {
  await openDashboard(page);
  await icon(page).click();
  await page.getByRole('button', { name: 'Add widget' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();

  await page.goBack();
  await expect(page.getByRole('dialog')).toBeHidden();
  await icon(page).click();
  await expect(done(page)).toBeVisible();
  // The page behind an open sheet is hidden from roles, so this also proves nothing covers it.
  await expect(page.getByRole('button', { name: 'Add widget' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
