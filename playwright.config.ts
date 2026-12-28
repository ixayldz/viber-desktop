import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: 'list',
  use: {
    channel: process.env.VIBER_DESKTOP_BROWSER,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
});
