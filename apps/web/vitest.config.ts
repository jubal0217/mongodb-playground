import { defineConfig } from 'vitest/config';

export default defineConfig({
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    name: 'web',
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
    // Building every lesson takes a few seconds, close to vitest's 5 seconds on a slow machine.
    testTimeout: 20_000,
  },
});
