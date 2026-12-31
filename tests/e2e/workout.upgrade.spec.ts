import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test as base, type Page } from '@playwright/test';
import { releases } from './upgrade-builds';
import { downloadBackup, restore } from './backup-helpers';
import { snapshot } from './launch-storage';
import {
  doneFromSummary, finishPartial, goOffline, logFirstSet, readStore, seedActiveProgram,
} from './workout-loop-helpers';

async function rememberClient(page: Page, revision: string) {
  await expect(page.locator('meta[name="release"]')).toHaveAttribute('content', revision);
  await page.evaluate(() => {
    const controller = navigator.serviceWorker.controller;
    if (!controller) throw new Error('Window is uncontrolled');
    Object.assign(window, { originalController: controller });
  });
}

async function expectWaiting(page: Page) {
  await expect.poll(() => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return {
      documentIntact: 'originalController' in window,
      controllerIntact: navigator.serviceWorker.controller === Reflect.get(window, 'originalController'),
      active: registration?.active?.state,
      waiting: registration?.waiting?.state,
    };
  }), { timeout: 120_000 }).toEqual({
    documentIntact: true, controllerIntact: true, active: 'activated', waiting: 'installed',
  });
}

async function expectNext(page: Page, workoutId: string) {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 2, name: 'Pull A' })).toBeVisible();
  await expect(page.getByText('Cycle 2 of 4')).toBeVisible();
  await page.goto('/history');
  const links = page.locator('a[href^="/workouts/"]');
  await expect(links).toHaveCount(1);
  await expect(links).toHaveAttribute('href', '/workouts/' + workoutId);
  await expect(links).toContainText('Push A');
  await links.click();
  await expect(page.getByText(/60 kg × 8/).first()).toBeVisible();
}

const setupTimeout = 45 * 60_000;

const test = base.extend<{
  upgrade: { temp: string, builds: Awaited<ReturnType<typeof releases>>, events: string[] },
}>({
  // oxlint-disable-next-line no-empty-pattern -- Playwright requires destructured fixture dependencies.
  upgrade: [async ({}, run, info) => {
    const temp = await mkdtemp(join(tmpdir(), 'ledger-update-'));
    const events: string[] = [];
    let builds: Awaited<ReturnType<typeof releases>> | undefined;
    try {
      builds = await releases(temp, events, performance.now() + setupTimeout);
      events.push(`A ${builds.previous}`, `B ${builds.candidate} (built ${builds.identity})`);
      await run({ temp, builds, events });
    } finally {
      builds?.close();
      try {
        await info.attach('upgrade', { body: events.join('\n'), contentType: 'text/plain' });
        await info.attach('blocked-attempts', {
          body: JSON.stringify(builds?.blocked ?? [], null, 2), contentType: 'application/json',
        });
      } finally {
        await rm(temp, { recursive: true, force: true, maxRetries: 3 });
      }
    }
  }, { timeout: setupTimeout }],
});

test('an installed update waits and recovers a workout offline and from file', async ({ upgrade, playwright, browser }, info) => {
  const { temp, builds, events } = upgrade;
  const launch = (offline: boolean) => playwright.chromium.launchPersistentContext(join(temp, 'installed'), {
    baseURL: builds.origin, viewport: info.project.use.viewport, isMobile: true, hasTouch: true,
    userAgent: info.project.use.userAgent, offline, acceptDownloads: true,
  });
  let context = await launch(false);
  try {
    const page = context.pages()[0];
    await goOffline(page, context);
    await seedActiveProgram(page, { currentCycleIndex: 1, targetCycleCount: 4 });
    await page.goto('/more/settings');
    await page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    await page.goto('/');
    await page.getByRole('button', { name: 'Start workout' }).click();
    await logFirstSet(page);
    await rememberClient(page, builds.previous);
    const second = await context.newPage();
    await second.goto('/');
    await rememberClient(second, builds.previous);
    await context.setOffline(false);
    const note = page.getByRole('textbox', { name: 'Exercise note' }).first();
    await note.fill('Elbows');
    builds.deploy();
    await page.evaluate(async () => (await navigator.serviceWorker.ready).update().then(() => undefined));
    await expectWaiting(page);
    await expectWaiting(second);
    events.push('A controls both windows, B installed and waiting');
    await second.close();
    await expectWaiting(page);
    await expect(note).toHaveValue('Elbows');
    await note.press('End');
    await note.pressSequentially(' tucked');
    await expect.poll(async () =>
      (await readStore<{ notes?: string }>(page, 'workoutExercises')).some(row => row.notes === 'Elbows tucked'),
    ).toBe(true);
    await expect(page.getByRole('checkbox', { name: 'Mark set 1 not done' }).first()).toBeChecked();
    await expectWaiting(page);
    const { stores: active } = await snapshot(page);
    expect(active.settings).toMatchObject([{ theme: 'dark' }]);
    const [workout] = active.workouts;
    const [checked] = active.sets.filter(row => row.completedAt != null);
    expect(checked).toMatchObject({ weight: 60, reps: 8 });
    expect(active.workoutExercises).toContainEqual(expect.objectContaining({
      id: checked.workoutExerciseId, workoutId: workout.id, notes: 'Elbows tucked',
    }));
    events.push('One A window, B still waiting, checked set and note persisted');
    await page.close();
    await context.close();

    builds.disconnect();
    context = await launch(true);
    const cold = context.pages()[0];
    const response = await cold.goto('/');
    expect(response?.fromServiceWorker()).toBe(true);
    expect(await cold.evaluate(() => navigator.onLine)).toBe(false);
    await rememberClient(cold, builds.identity);
    await expect(cold.locator('html')).toHaveClass(/\bdark\b/);
    expect(builds.unexpected()).toEqual([]);
    events.push('B controlled the offline cold document, zero unexpected origin requests');
    await cold.getByRole('link', { name: 'Open workout, Push A' }).click();
    await expect(cold.getByRole('button', { name: 'Set 1 weight in kilograms' })).toHaveText('60');
    await expect(cold.getByRole('checkbox', { name: 'Mark set 1 not done' })).toBeChecked();
    await expect(cold.getByRole('textbox', { name: 'Exercise note' }).first()).toHaveValue('Elbows tucked');
    const resumed = (await snapshot(cold)).stores;
    expect(resumed.workouts).toEqual(active.workouts);
    expect(resumed.sets).toEqual(active.sets);
    expect(resumed.workoutExercises).toEqual(active.workoutExercises);
    await finishPartial(cold);
    await doneFromSummary(cold);
    await expectNext(cold, workout.id);
    const { stores: finished } = await snapshot(cold);
    expect(finished.workouts).toEqual([expect.objectContaining({ id: workout.id, status: 'finished' })]);
    expect(finished.sets.filter(row => row.deletedAt == null)).toEqual([
      expect.objectContaining({ id: checked.id, completedAt: checked.completedAt, weight: 60, reps: 8 }),
    ]);
    expect(finished.programs).toMatchObject([{
      id: workout.programId, completedDayIds: [workout.programDayId], currentDayIndex: 1, currentCycleIndex: 1,
    }]);
    // Finishing moves the local revision and no preference.
    const { device, ...settings } = finished.settings[0];
    expect(device).toEqual({ generation: expect.any(String), revision: expect.any(Number) });
    const { device: _device, ...activeSettings } = active.settings[0];
    expect(settings).toEqual(activeSettings);
    events.push(`Finished ${workout.id} once, set ${checked.id}, 60 kg × 8, cycle 2 of 4, Pull A next`);
    await cold.goto('/more/data');
    const backup = await downloadBackup(cold);
    await context.close();
    expect(builds.unexpected()).toEqual([]);
    events.push('Offline backup complete, zero unexpected origin requests through shutdown');

    builds.reconnect();
    context = await browser.newContext({ baseURL: builds.origin });
    const clean = await context.newPage();
    await clean.goto('/more/data');
    expect(await readStore(clean, 'workouts')).toEqual([]);
    const reload = clean.waitForEvent('load');
    await restore(clean, backup);
    await reload;
    await expectNext(clean, workout.id);
    await expect(clean.locator('html')).toHaveClass(/\bdark\b/);
    const restored = (await snapshot(clean)).stores;
    for (const table of ['programs', 'programDays', 'programExercises', 'workouts', 'workoutExercises', 'sets']) {
      expect(restored[table]).toEqual(finished[table]);
    }
    expect(restored.settings).toEqual([{
      ...settings, backup: {}, device: { generation: expect.any(String), revision: 0 },
      sync: { ...settings.sync, lastPulledAt: {} },
    }]);
    events.push('Independent profile restored matching history, settings, program, exercises and sets');
  } finally {
    await context.close();
  }
});
