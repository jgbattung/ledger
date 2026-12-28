import { test, type Locator, type Page } from '@playwright/test';

const centre = async (locator: Locator) => {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/**
 * Drags `handle` onto `target`. On a touch project (S23 Ultra) the drag is
 * real touch input through CDP, so it exercises the same pointer path as a
 * finger; elsewhere it is a mouse drag.
 */
export async function drag(page: Page, handle: Locator, target: Locator) {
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
