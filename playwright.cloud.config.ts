import { defineConfig } from '@playwright/test';
import appConfig from './playwright.config';
import { readTarget } from './tests/cloud/stack.ts';

// Checked while loading, so a wrong target fails before anything can write.
const local = readTarget(process.env).name === 'local';
const phone = appConfig.projects!.find((project) => project.name === 'mobile-chrome')!.use;

export default defineConfig({
  testDir: 'tests/cloud',
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  globalSetup: './tests/cloud/setup.ts',
  // Traces, videos and screenshots record typed passwords.
  use: { trace: 'off', video: 'off', screenshot: 'off' },
  projects: [
    { name: 'access', testMatch: 'access.spec.ts' },
    ...(local
      ? [
          {
            name: 'account',
            testMatch: 'account.spec.ts',
            use: { ...phone, baseURL: 'http://localhost:5176' },
          },
          { name: 'harness', testMatch: 'harness.spec.ts' },
          { name: 'records', testMatch: 'records.spec.ts' },
          {
            name: 'sync',
            testMatch: 'sync.spec.ts',
            use: { ...phone, baseURL: 'http://localhost:5176' },
          },
        ]
      : []),
  ],
  webServer: local
    ? {
        command: 'npm run dev:cloud:local',
        url: 'http://localhost:5176',
        reuseExistingServer: false,
      }
    : undefined,
});
