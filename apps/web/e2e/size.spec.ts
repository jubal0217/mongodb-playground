import { gzipSync } from 'node:zlib';
import { expect, test } from '@playwright/test';

/**
 * The JavaScript each page loads, gzipped, against the budgets: 480 kB (480,000 bytes) for the
 * playground and 160 kB for every other page. Next.js itself is about 140 kB of each.
 */
const BUDGETS: [path: string, kB: number][] = [
  ['/', 160],
  ['/about', 160],
  ['/licensing', 160],
  ['/privacy', 160],
  ['/modules', 160],
  ['/modules/replica-set', 160],
  ['/modules/standalone', 160],
  ['/modules/standalone/install', 160],
  ['/modules/replica-set/overview', 160],
  ['/play', 160],
  ['/play/install', 480],
  ['/play/create-user', 480],
  ['/play/os-config', 480],
  ['/play/replica-set', 480],
];

for (const [path, budget] of BUDGETS) {
  test(`${path} loads at most ${budget} kB of JavaScript`, async ({ page }) => {
    const scripts = new Map<string, Promise<Buffer>>();
    page.on('response', (r) => {
      if (new URL(r.url()).pathname.endsWith('.js')) scripts.set(r.url(), r.body());
    });
    await page.goto(path, { waitUntil: 'networkidle' });
    if (path.startsWith('/play/')) await expect(page.locator('.xterm-rows')).toContainText('$');
    const bodies = await Promise.all(scripts.values());
    const kB = bodies.reduce((sum, b) => sum + gzipSync(b).length, 0) / 1000;
    test.info().annotations.push({ type: 'size', description: `${kB.toFixed(1)} kB` });
    console.log(`${path}: ${kB.toFixed(1)} of ${budget} kB`);
    expect(kB).toBeLessThanOrEqual(budget);
    // Fewer than this means the measurement missed the scripts.
    expect(kB).toBeGreaterThan(100);
  });
}
