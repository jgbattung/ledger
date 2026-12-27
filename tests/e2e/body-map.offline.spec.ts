import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { goOffline } from './workout-loop-helpers';

// One point well inside each region of the front view, in the approved drawing's
// own coordinates (viewBox 44 90 640 1266), and the heat step it must show.
const VIEW_BOX = { x: 44, y: 90, width: 640, height: 1266 };
const POINTS = {
  chest: { x: 308, y: 370, step: 2 },
  'side delts': { x: 204, y: 346, step: 1 },
  'front delts': { x: 240, y: 322, step: 0 },
  triceps: { x: 220, y: 482, step: 3 },
  quads: { x: 276, y: 790, step: 0 },
};

/** A finished workout: 6 chest sets, 3 side delt sets and 7 triceps sets. */
async function seedFinishedWorkout(page: Page) {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('ledger');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const base = { createdAt: 1, updatedAt: 1, deletedAt: null };
      const startedAt = Date.now() - 3_600_000;
      const tx = db.transaction(['workouts', 'workoutExercises', 'sets'], 'readwrite');
      tx.objectStore('workouts').put({
        ...base,
        id: 'w1',
        name: 'Push',
        startedAt,
        finishedAt: startedAt + 3_000_000,
        status: 'finished',
      });
      const logged: [string, number][] = [
        ['barbell-bench-press', 6],
        ['cable-lateral-raise', 3],
        ['rope-triceps-pushdown', 7],
      ];
      logged.forEach(([exerciseId, count], i) => {
        tx.objectStore('workoutExercises').put({
          ...base,
          id: `we${i}`,
          workoutId: 'w1',
          orderIndex: i,
          exerciseRef: { source: 'db', exerciseId },
        });
        for (let n = 0; n < count; n++) {
          tx.objectStore('sets').put({
            ...base,
            id: `s${i}-${n}`,
            workoutExerciseId: `we${i}`,
            orderIndex: n,
            type: 'working',
            weight: 20,
            reps: 10,
            rir: 1,
            rirIsPlus: false,
            completedAt: startedAt + 600_000,
          });
        }
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
}

/**
 * Compares the pixel at every point of the front figure with the heat token it
 * must show. `frame` is the element the PNG is a picture of.
 */
async function expectColouredMap(page: Page, png: Buffer, frame: Locator) {
  const figure = frame.locator('svg:has([data-muscle])').first();
  const frameBox = (await frame.boundingBox())!;
  const box = (await figure.boundingBox())!;
  const samples = Object.entries(POINTS).map(([muscle, { x, y, step }]) => ({
    muscle,
    step,
    // Fractions of the picture, so its pixel density does not matter.
    x: (box.x - frameBox.x + ((x - VIEW_BOX.x) / VIEW_BOX.width) * box.width) / frameBox.width,
    y: (box.y - frameBox.y + ((y - VIEW_BOX.y) / VIEW_BOX.height) * box.height) / frameBox.height,
  }));
  const pixels = await figure.evaluate(
    async (svg, { base64, samples }) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const picture = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      picture.drawImage(image, 0, 0);
      // The tokens resolve where the figure sits: the share card is always dark.
      const probe = svg.parentElement!.appendChild(document.createElement('i'));
      const swatch = new OffscreenCanvas(1, 1).getContext('2d')!;
      const tokens = [0, 1, 2, 3].map((step) => {
        probe.style.color = `var(--heat-${step})`;
        swatch.fillStyle = getComputedStyle(probe).color;
        swatch.fillRect(0, 0, 1, 1);
        return [...swatch.getImageData(0, 0, 1, 1).data];
      });
      probe.remove();
      return samples.map(({ muscle, step, x, y }) => ({
        muscle,
        actual: [
          ...picture.getImageData(Math.floor(x * image.width), Math.floor(y * image.height), 1, 1)
            .data,
        ],
        expected: tokens[step],
      }));
    },
    { base64: png.toString('base64'), samples },
  );
  for (const { muscle, actual, expected } of pixels) {
    const off = Math.max(...actual.map((channel, i) => Math.abs(channel - expected[i])));
    expect.soft(off, `${muscle}: ${actual} should be ${expected}`).toBeLessThanOrEqual(3);
  }
}

// Runs against `vite preview` of the prod build (offline-chrome project).
test('the summary and the saved Map and Sticker images show the coloured body map while offline', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await goOffline(page, context);
  await seedFinishedWorkout(page);

  await page.goto('/workouts/w1');
  await expect(page.getByRole('heading', { level: 1, name: 'Push' })).toBeVisible();
  const summary = page.locator('div:has(> div > svg [data-muscle])').first();
  await expect(summary).toBeVisible();
  await test.step('summary', async () => {
    await expectColouredMap(page, await summary.screenshot(), summary);
  });

  await page.getByRole('button', { name: 'Share image' }).click();
  for (const template of ['Map', 'Sticker']) {
    await test.step(`${template} image`, async () => {
      await page.getByRole('radio', { name: template }).click();
      const card = page.locator(`[data-template="${template.toLowerCase()}"]`);
      await expect(card).toBeVisible();
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Save image' }).click();
      await expectColouredMap(page, await readFile(await (await download).path()), card);
    });
  }
});
