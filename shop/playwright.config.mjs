import { defineConfig } from '@playwright/test';

// Uses the Chrome already on the computer. Start the shop first (npm run build, npm start), or let this start it.
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  workers: 3,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: 'list',
  use: { baseURL: 'http://localhost:3100', channel: 'chrome', trace: 'retain-on-failure' },
  projects: [
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
    { name: 'computer', use: { viewport: { width: 1280, height: 900 } } },
  ],
  webServer: { command: 'npm start', url: 'http://localhost:3100', reuseExistingServer: true },
});
