import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: ['packages/*', 'apps/web', 'tools/docs-check'],
    // `pnpm test:coverage` (CI) measures sim-core and fails under 90% of lines (plan, M1).
    coverage: {
      provider: 'v8',
      include: ['packages/sim-core/src/**/*.ts'],
      reporter: ['text-summary'],
      thresholds: { lines: 90 },
    },
  },
});
