import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { releases } from './upgrade-builds';
import { goOffline, logFirstSet, readStore, seedActiveProgram } from './workout-loop-helpers';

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

test('an installed update waits while a workout is open', async ({ playwright }, info) => {
  const temp = await mkdtemp(join(tmpdir(), 'ledger-update-'));
  try {
    const builds = await releases(temp);
    try {
      const context = await playwright.chromium.launchPersistentContext(join(temp, 'installed'), {
        baseURL: builds.origin, viewport: info.project.use.viewport, isMobile: true, hasTouch: true,
        userAgent: info.project.use.userAgent,
      });
      try {
        const page = context.pages()[0];
        await goOffline(page, context);
        await seedActiveProgram(page);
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
      } finally {
        await context.close();
      }
    } finally {
      builds.close();
    }
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
});
