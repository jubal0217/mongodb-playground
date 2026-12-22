import { defineConfig } from 'vitest/config';

// The property tests type thousands of lines, close to vitest's 5 seconds on a slow machine.
// A project doesn't take this from the config at the root.
export default defineConfig({ test: { testTimeout: 20_000 } });
