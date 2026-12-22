import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The property tests type thousands of lines, close to vitest's 5 seconds on a slow machine.
    testTimeout: 20_000,
    projects: ['packages/*', 'apps/web', 'tools/docs-check'],
    coverage: {
      provider: 'v8',
      include: ['packages/sim-core/src/**/*.ts'],
      reporter: ['text-summary'],
      thresholds: { lines: 90 },
    },
  },
});
