import { defineConfig } from 'vitest/config';

// The tests that follow every hint take a few seconds each, close to vitest's 5 seconds on a slow machine.
// A project doesn't take this from the config at the root.
export default defineConfig({ test: { testTimeout: 20_000 } });
