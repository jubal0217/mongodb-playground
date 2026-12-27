import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

/** The browser's Back button, with the page kept as it was. Playwright's Chromium has that off. */
test.use({
  // Its headless shell can't do it at all.
  channel: 'chromium',
  launchOptions: async ({ launchOptions }, launch) => {
    await launch({ ...launchOptions, ignoreDefaultArgs: ['--disable-back-forward-cache'] });
  },
});

const screen = (page: Page) => page.locator('.term-window:not([hidden]) .xterm-rows');

test('a save that leaving the page interrupts is made up for on the way back', async ({
  page,
  context,
}) => {
  await page.goto('/play/install');
  await expect(screen(page)).toContainText('$');
  await page.locator('.term-box').click();
  await page.keyboard.type('echo one');
  await page.evaluate(() => {
    addEventListener('pageshow', (e) => (document.title = `kept: ${e.persisted}`));
    // The save starts right after the key, and the page is left while it runs.
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key) {
      if (typeof value === 'object') window.open('/about', '_self');
      IDBObjectStore.prototype.put = put;
      return put.call(this, value, key);
    };
  });
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/about/);
  // Another page of the site can use the storage in the meantime.
  const other = await context.newPage();
  await other.goto('/play/replica-set');
  await expect(screen(other)).toContainText('$', { timeout: 2500 });
  await other.close();

  // A page that was kept doesn't load again.
  await page.goBack({ waitUntil: 'commit' });
  await expect(page).toHaveTitle('kept: true');
  await expect(screen(page)).toContainText('one');
  await expect(page.locator('.saving')).toHaveText('Saved in this browser');
  await page.reload();
  await expect(screen(page)).toContainText('one');
});
