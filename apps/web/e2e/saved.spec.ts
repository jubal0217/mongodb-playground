import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

/** Labs that the browser keeps: a reload, another tab, a reset, and storage that doesn't work. */

const screen = (page: Page) => page.locator('.term-window:not([hidden]) .xterm-rows');
const saving = (page: Page) => page.locator('.saving');
const step = (page: Page) => page.locator('.progress b');

async function open(page: Page, scenario = 'install') {
  await page.goto(`/play/${scenario}`);
  await expect(screen(page)).toContainText('$');
}

async function run(page: Page, line: string, shows: string) {
  await page.locator('.term-box').click();
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
  await expect(screen(page)).toContainText(shows);
}

test('a reload brings the lab back', async ({ page }) => {
  await open(page);
  await expect(saving(page)).toHaveCount(0);
  const command = await page.locator('.step-card .cmd code').first().textContent();
  await page.locator('.term-box').click();
  await page.keyboard.insertText(command!);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: /^Next step/ }).click();
  await run(page, 'echo x >> /etc/hosts', 'Permission denied');
  await expect(saving(page)).toHaveText('Saved in this browser');
  await expect(step(page)).toHaveText('Step 2 of 8');
  const before = await screen(page).innerText();

  await page.waitForTimeout(300);
  await page.reload();
  await expect(step(page)).toHaveText('Step 2 of 8');
  await expect(screen(page)).toContainText('Permission denied');
  expect(await screen(page).innerText()).toBe(before);
  await expect(page.getByRole('tab', { name: /^Notes/ })).toContainText('1');
  await expect(saving(page)).toHaveText('Saved in this browser');
  await run(page, 'tail -n 1 /etc/yum.repos.d/mongodb-org-9.0.repo', 'server-9.asc');
});

test('until a saved lab is back, the page does not show the first step', async ({ page }) => {
  await open(page);
  await run(page, 'echo one', 'one');
  await expect(saving(page)).toBeVisible();
  let go = () => {};
  const wait = new Promise<void>((resolve) => (go = resolve));
  // The simulator loads late, as it does on a slow connection.
  const page2 = await page.context().newPage();
  await page2.route('**/*.js', async (route) => {
    await wait;
    await route.continue();
  });
  await page2.goto('/play/install', { waitUntil: 'commit' });
  await expect(page2.locator('.term-wait')).toBeVisible();
  await expect(page2.locator('.lab-panel')).toBeHidden();
  await expect(page2.locator('.cards')).toBeHidden();
  go();
  await expect(page2.locator('.lab-panel')).toBeVisible();
  await expect(screen(page2)).toContainText('one');
});

test('a lab goes on in the tab that opened it last', async ({ page, context }) => {
  await open(page);
  await run(page, 'echo first', 'first');
  await expect(saving(page)).toBeVisible();
  await page.waitForTimeout(300);

  const other = await context.newPage();
  await open(other);
  await expect(screen(other)).toContainText('first');
  await run(other, 'echo second', 'second');
  await other.waitForTimeout(300);

  // The first tab still has its own copy. What is run in it isn't saved over the other's.
  await run(page, 'echo fork', 'fork');
  const here = page.getByRole('button', { name: 'Continue here' });
  await expect(here).toBeFocused();
  await expect(page.locator('.term-wait')).toContainText('You opened this lab in another tab');
  await expect(page.getByRole('button', { name: 'Reset' })).toBeDisabled();
  await here.press('Enter');
  await expect(screen(page)).toContainText('second');
  await expect(screen(page)).not.toContainText('fork');
  await expect(page.getByRole('textbox', { name: /^Terminal on/ })).toBeFocused();

  await other.evaluate(() => dispatchEvent(new Event('focus')));
  await expect(other.getByRole('button', { name: 'Continue here' })).toBeVisible();
});

test('a lab left for another page is the one that comes back', async ({ page }) => {
  await open(page);
  await run(page, 'echo one', 'one');
  await page.getByRole('link', { name: 'About' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/About/);
  await page.reload();
  await page.getByRole('link', { name: 'Playground', exact: true }).click();
  await expect(screen(page)).toContainText('one');
});

test('Reset deletes the saved copy too', async ({ page }) => {
  await open(page);
  await run(page, 'echo one', 'one');
  await expect(saving(page)).toBeVisible();
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(saving(page)).toBeHidden();
  await page.getByRole('button', { name: 'Start again' }).click();
  await expect(screen(page)).not.toContainText('one');
  await expect(saving(page)).toHaveCount(0);
  await page.reload();
  await expect(screen(page)).toContainText('$');
  await expect(screen(page)).not.toContainText('one');
  expect(await page.evaluate(() => document.documentElement.dataset.saved)).toBeUndefined();
});

test('the lab works when the browser blocks its storage', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'indexedDB', {
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    }),
  );
  await open(page);
  await expect(saving(page)).toHaveText("Not saved: this browser doesn't let the site keep data.");
  await expect(page.getByRole('log')).toContainText('Not saved');
  await run(page, 'echo one', 'one');
});

test('the lab says when the browser has no room for it, and saves again once it has', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    const error = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'error')!;
    IDBObjectStore.prototype.put = function (value: unknown, key) {
      const request = put.call(this, value, key);
      if (typeof value === 'object' && document.documentElement.dataset.full)
        this.transaction.abort();
      return request;
    };
    Object.defineProperty(IDBTransaction.prototype, 'error', {
      get(this: IDBTransaction) {
        return document.documentElement.dataset.full
          ? new DOMException('full', 'QuotaExceededError')
          : (error.get!.call(this) as DOMException);
      },
    });
  });
  await open(page);
  await page.evaluate(() => (document.documentElement.dataset.full = 'yes'));
  await run(page, 'echo one', 'one');
  await expect(saving(page)).toHaveText('Not saved: this browser has no room left for the lab.');
  await page.evaluate(() => delete document.documentElement.dataset.full);
  await run(page, 'echo two', 'two');
  await expect(saving(page)).toHaveText('Saved in this browser');
});

test('a saved lab this version can’t read starts again', async ({ page }) => {
  await open(page);
  await run(page, 'echo one', 'one');
  await expect(saving(page)).toBeVisible();
  await page.goto('/about');
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        indexedDB.open('mongodb-playground').onsuccess = (e) => {
          const db = (e.target as IDBOpenDBRequest).result;
          const tx = db.transaction('labs', 'readwrite');
          const labs = tx.objectStore('labs');
          labs.get('install').onsuccess = (got) => {
            const lab = (got.target as IDBRequest<{ format: number }>).result;
            labs.put({ ...lab, format: 0 }, 'install');
          };
          tx.oncomplete = () => (db.close(), resolve(null));
        };
      }),
  );
  await open(page);
  await expect(saving(page)).toHaveText(
    'This lab has changed since you were here, so it starts again.',
  );
  await expect(screen(page)).not.toContainText('one');
  await run(page, 'echo two', 'two');
  await expect(saving(page)).toHaveText('Saved in this browser');
});
