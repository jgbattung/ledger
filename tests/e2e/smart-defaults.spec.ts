import { expect, test, type Page } from '@playwright/test';
import { readStore, seedActiveProgram, doneFromSummary, declineProgramUpdate } from './workout-loop-helpers';

type SetRow = {
  workoutExerciseId: string;
  orderIndex: number;
  weight: number;
  reps: number;
  rir: number;
  completedAt?: number;
  deletedAt: number | null;
};

const BENCH = 'Barbell Bench Press';

async function startPushA(page: Page) {
  await page.getByRole('link', { name: 'Workout', exact: true }).click();
  await page.getByRole('link', { name: /Push A/ }).click();
  await page.getByRole('button', { name: 'Start workout' }).click();
  await expect(page).toHaveURL(/\/session$/);
  await expect(page.getByRole('heading', { level: 2, name: BENCH })).toBeVisible();
}

/** Types weight x reps into set `n` through the number pad, hides the pad and checks the set. */
async function logSet(page: Page, n: number, weight: string, reps: string) {
  const pad = page.getByRole('group', { name: 'Number pad' });
  const key = (name: string) => pad.getByRole('button', { name, exact: true });
  await page.getByRole('button', { name: `Set ${n} weight in kilograms` }).click();
  for (const digit of weight) await key(digit).click();
  await key('Next').click();
  for (const digit of reps) await key(digit).click();
  await page.getByRole('button', { name: 'Hide keypad' }).click();
  await page.getByRole('checkbox', { name: `Mark set ${n} done` }).click();
  await expect(page.getByRole('checkbox', { name: `Mark set ${n} not done` })).toHaveAttribute(
    'aria-checked',
    'true',
  );
}

/** Finishes from the menu, confirming the "unchecked sets" prompt when it appears. */
async function finish(page: Page) {
  await tapFinish(page);
  await doneFromSummary(page);
}

/** The same, staying on the summary. */
async function tapFinish(page: Page) {
  await page.getByRole('button', { name: 'Workout menu' }).click();
  await page.getByRole('button', { name: 'Finish workout' }).click();
  const confirm = page.getByRole('dialog', { name: /^Finish with/ });
  if (await confirm.isVisible().catch(() => false)) {
    await confirm.getByRole('button', { name: 'Finish workout' }).click();
  }
}

test('LIB-10: log 100x8, and the next session pre-fills set 1 with 100 and 8', async ({ page }) => {
  test.setTimeout(90_000);
  await seedActiveProgram(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Start workout' }).click();
  await expect(page.getByRole('heading', { level: 2, name: BENCH })).toBeVisible();
  await logSet(page, 1, '100', '8');
  await finish(page);

  await startPushA(page);
  await expect(page.getByRole('button', { name: 'Set 1 weight in kilograms' })).toHaveText('100');
  await expect(page.getByRole('button', { name: /^Set 1 reps/ })).toHaveText(/^8/);

  const rows = (await readStore<SetRow>(page, 'sets')).filter(
    (s) => s.deletedAt == null && s.completedAt == null && s.orderIndex === 0 && s.weight === 100,
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ weight: 100, reps: 8, rir: 0 });
});

test('row mapping: 100x8 and 90x6 come back as set 1 and set 2, matching Previous', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await seedActiveProgram(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Start workout' }).click();
  await expect(page.getByRole('heading', { level: 2, name: BENCH })).toBeVisible();
  await logSet(page, 1, '100', '8');
  await logSet(page, 2, '90', '6');
  await finish(page);

  await startPushA(page);
  const first = page.getByRole('row', { name: 'Set 1' });
  const second = page.getByRole('row', { name: 'Set 2' });
  await expect(page.getByRole('button', { name: 'Set 1 weight in kilograms' })).toHaveText('100');
  await expect(page.getByRole('button', { name: /^Set 1 reps/ })).toHaveText(/^8/);
  await expect(page.getByRole('button', { name: 'Set 2 weight in kilograms' })).toHaveText('90');
  await expect(page.getByRole('button', { name: /^Set 2 reps/ })).toHaveText(/^6/);
  await expect(first).toContainText('100 kg × 8');
  await expect(second).toContainText('90 kg × 6');
});

test('a pre-filled set is checked with one tap, without opening the number pad', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await seedActiveProgram(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Start workout' }).click();
  await expect(page.getByRole('heading', { level: 2, name: BENCH })).toBeVisible();
  await logSet(page, 1, '100', '8');
  await finish(page);

  await startPushA(page);
  await page.getByRole('checkbox', { name: 'Mark set 1 done' }).click();
  await expect(page.getByRole('checkbox', { name: 'Mark set 1 not done' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(page.getByRole('group', { name: 'Number pad' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Set 1 weight in kilograms' })).toHaveText('100');
  await expect(page.getByRole('button', { name: /^Set 1 reps/ })).toHaveText(/^8/);
});

/** Swaps the open bench to Dumbbell Bench Press with the given sheet choice. */
async function swapBenchToDbPress(page: Page, mode: RegExp) {
  await page.getByRole('button', { name: 'Swap' }).click();
  await expect(page).toHaveURL(/\/session\/swap\//);
  await page.getByRole('searchbox').fill('dumbbell bench press');
  await page.getByRole('button', { name: /^Select Dumbbell Bench Press(?! with)/ }).click();
  const sheet = page.getByRole('dialog', { name: /Swap to Dumbbell Bench Press/ });
  await sheet.getByRole('button', { name: mode }).click();
  await expect(page).toHaveURL(/\/session$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Dumbbell Bench Press' })).toBeVisible();
}

test('a reset swap pre-fills the rows from the new exercise, row by row', async ({ page }) => {
  test.setTimeout(120_000);
  await seedActiveProgram(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Start workout' }).click();
  await expect(page.getByRole('heading', { level: 2, name: BENCH })).toBeVisible();
  await swapBenchToDbPress(page, /Keep targets/);
  await logSet(page, 1, '30', '10');
  await logSet(page, 2, '28', '9');
  await tapFinish(page);
  await declineProgramUpdate(page, 'Push A', {
    exercise: 'Dumbbell Bench Press',
    detail: 'Replaces Barbell Bench Press, same 3 sets of 8-12',
  });
  await doneFromSummary(page);

  await startPushA(page);
  await expect(page.getByRole('button', { name: 'Set 1 weight in kilograms' })).not.toHaveText('30');
  await swapBenchToDbPress(page, /Reset targets/);
  await expect(page.getByRole('button', { name: 'Set 1 weight in kilograms' })).toHaveText('30');
  await expect(page.getByRole('button', { name: /^Set 1 reps/ })).toHaveText(/^10/);
  await expect(page.getByRole('button', { name: 'Set 2 weight in kilograms' })).toHaveText('28');
  await expect(page.getByRole('button', { name: /^Set 2 reps/ })).toHaveText(/^9/);
  await expect(page.getByRole('button', { name: 'Set 3 weight in kilograms' })).toHaveText('28');
});

test('REC-3: a logged five-rep record appears on the summary and in Progress', async ({ page }) => {
  test.setTimeout(90_000);
  await seedActiveProgram(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Start workout' }).click();
  await logSet(page, 1, '100', '5');
  await finish(page);

  await startPushA(page);
  await logSet(page, 1, '105', '5');
  await page.getByRole('button', { name: 'Workout menu' }).click();
  await page.getByRole('button', { name: 'Finish workout' }).click();
  await page.getByRole('dialog', { name: /^Finish with/ }).getByRole('button', { name: 'Finish workout' }).click();
  const records = page.getByRole('region', { name: /New records/ });
  const row = records.getByRole('listitem').filter({ hasText: 'Best for 5 reps' });
  await expect(row.getByText('105 kg × 5', { exact: true })).toBeVisible();
  await expect(row.getByText(/^Previous best 100 kg × 5 ·/)).toBeVisible();

  await page.goto('/exercises/db/barbell-bench-press');
  await page.getByRole('tab', { name: 'Progress' }).click();
  const grid = page.locator('section').filter({ has: page.getByRole('heading', { name: /^Rep maxes/ }) });
  await expect(grid.getByRole('listitem').nth(4).getByRole('link')).toHaveAccessibleName(/^5\s+105\s*kg\b/);
});
