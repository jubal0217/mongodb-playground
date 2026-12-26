import { defineConfig } from '@playwright/test';

const PORT = 4173;

/** Runs against the built site: `pnpm build` first. */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1280, height: 800 },
    // Rounds characters up to whole pixels, as some Linux desktops do. The terminal is narrowest then.
    launchOptions: { args: ['--font-render-hinting=full'] },
  },
  webServer: {
    command: 'node e2e/serve.mjs',
    env: { PORT: String(PORT) },
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
  },
});
