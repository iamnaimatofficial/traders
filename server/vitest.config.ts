import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    restoreMocks: true,
    // Integration tests share one PostgreSQL database and truncate between
    // cases, so they must not run concurrently with each other.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
    setupFiles: ['tests/helpers/setup-env.ts'],
  },
});
