import { expect, test } from '@playwright/test';

// Full Chromium: the default headless shell reports no installability errors at
// all, even for a broken manifest, so this check would prove nothing there.
test.use({ channel: 'chromium' });

// Runs against `vite preview` of the prod build (offline-chrome project).
test('Chrome reports no install problem for the production build', async ({ page, context }) => {
  await page.goto('/');
  const session = await context.newCDPSession(page);
  const { installabilityErrors } = await session.send('Page.getInstallabilityErrors');

  // Playwright contexts count as incognito, so a healthy build reports exactly
  // this one. The exact list also fails on a browser that answers with nothing.
  expect(installabilityErrors.map((error) => error.errorId)).toEqual(['in-incognito']);
});
