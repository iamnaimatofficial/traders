import { defineConfig } from '@playwright/test';

// Started by run.mjs, which has a POS and a shop ready. One test at a time: they share that POS.
export default defineConfig({
  testDir: '.',
  workers: 1,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  reporter: 'list',
  use: { baseURL: 'http://localhost:3101', channel: 'chrome', trace: 'retain-on-failure' },
  projects: [
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
    { name: 'computer', use: { viewport: { width: 1280, height: 900 } } },
  ],
});
