import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const clientRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': path.resolve(clientRoot, 'src') } },
  test: {
    environment: 'jsdom',
    globals: false,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    restoreMocks: true,
    css: false,
    /*
     * Vitest's default is 5 s, which these tests do not need and a loaded
     * machine cannot meet. Every file here mounts React, jsdom and a query
     * client; run 29 of them across a handful of workers on a modest CPU and a
     * test that takes 300 ms in isolation can wait seconds for a slice. The
     * result was a suite that failed a different dozen tests on every run.
     *
     * A longer ceiling costs nothing on a passing run — it is a deadline, not a
     * delay — and only shows up when something is genuinely stuck, which is the
     * one case the timeout is for.
     */
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
