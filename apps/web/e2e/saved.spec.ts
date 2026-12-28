import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import type { SavedLab } from '../src/terminal/saved';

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

  const other = await context.newPage();
  await open(other);
  await expect(screen(other)).toContainText('first');
  await run(other, 'echo second', 'second');
  await expect(saving(other)).toBeVisible();

  // The first tab still has its own copy. What is run in it isn't saved over the other's.
  await page.locator('.term-box').click();
  await page.keyboard.type('echo fork');
  await page.keyboard.press('Enter');
  const here = page.getByRole('button', { name: 'Continue here' });
  await expect(page.locator('.term-wait')).toContainText(
    'You opened or reset this lab in another tab',
  );
  // A key typed as the lab stops is lost. It doesn't press the button.
  await expect(page.locator('.term-wait')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(here).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reset' })).toBeDisabled();
  await expect(page.locator('.lab-panel')).toBeHidden();
  await here.press('Enter');
  await expect(screen(page)).toContainText('second');
  await expect(screen(page)).not.toContainText('fork');
  await expect(page.getByRole('textbox', { name: /^Terminal on/ })).toBeFocused();

  await other.evaluate(() => dispatchEvent(new Event('focus')));
  await expect(other.getByRole('button', { name: 'Continue here' })).toBeVisible();
});

test('the question before a reset goes away when another tab takes the lab', async ({
  page,
  context,
}) => {
  await open(page);
  await run(page, 'echo first', 'first');
  await page.getByRole('button', { name: 'Reset' }).click();
  const other = await context.newPage();
  await open(other);
  await run(other, 'echo second', 'second');
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await expect(page.getByRole('button', { name: 'Continue here' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start again' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Continue here' }).click();
  await expect(screen(page)).toContainText('second');
  await expect(page.getByRole('button', { name: 'Start again' })).toHaveCount(0);
});

test('a lab left for another page is the one that comes back', async ({ page }) => {
  await open(page);
  await run(page, 'echo one', 'one');
  await page.getByRole('link', { name: 'About' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/About/);
  await page.reload();
  await page.getByRole('link', { name: 'Playground', exact: true }).click();
  await page.getByRole('link', { name: /^Continue ?: Install/ }).click();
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
  await expect(saving(page)).toHaveText("Not saved: the site can't use this browser's storage.");
  await expect(page.getByRole('log')).toContainText('Not saved');
  await run(page, 'echo one', 'one');
});

test('a saved lab is still there after the storage did not answer', async ({ page, context }) => {
  await open(page);
  await run(page, 'echo one', 'one');
  await expect(saving(page)).toBeVisible();
  await page.close();
  const stuck = await context.newPage();
  await stuck.addInitScript(() => {
    IDBFactory.prototype.open = () => ({}) as IDBOpenDBRequest;
  });
  await open(stuck);
  await expect(saving(stuck)).toHaveText(/^Not saved: the browser's storage didn't answer/);
  await run(stuck, 'echo two', 'two');
  await stuck.close();
  const again = await context.newPage();
  await open(again);
  await expect(screen(again)).toContainText('one');
  await expect(screen(again)).not.toContainText('two');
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

test('the lab says when the storage stops answering', async ({ page, context }) => {
  await open(page);
  await run(page, 'echo one', 'one');
  await expect(saving(page)).toHaveText('Saved in this browser');
  // Another page keeps the database to itself.
  const busy = await context.newPage();
  await busy.goto('/about');
  await busy.evaluate(
    () =>
      new Promise((resolve) => {
        indexedDB.open('mongodb-playground').onsuccess = (e) => {
          const labs = (e.target as IDBOpenDBRequest).result
            .transaction('labs', 'readwrite')
            .objectStore('labs');
          const again = () => (labs.get('install').onsuccess = again);
          again();
          resolve(null);
        };
      }),
  );
  await run(page, 'echo two', 'two');
  await expect(saving(page)).toHaveText("Not saved yet: the browser's storage doesn't answer.");
  await busy.close();
  await expect(saving(page)).toHaveText('Saved in this browser');
  await page.reload();
  await expect(screen(page)).toContainText('two');
});

/** Changes the saved replica set lab, in a page that doesn't have it open. */
async function edit(page: Page, change: object) {
  await page.goto('/about');
  await page.evaluate(
    (change) =>
      new Promise((resolve) => {
        indexedDB.open('mongodb-playground').onsuccess = (e) => {
          const db = (e.target as IDBOpenDBRequest).result;
          const tx = db.transaction('labs', 'readwrite');
          const labs = tx.objectStore('labs');
          labs.get('replica-set').onsuccess = (got) => {
            const lab = (got.target as IDBRequest<SavedLab>).result;
            labs.put({ ...lab, ...change, pg: { ...lab.pg, ...change } }, 'replica-set');
          };
          tx.oncomplete = () => (db.close(), resolve(null));
        };
      }),
    change,
  );
}

for (const [what, change] of [
  ['of another format', { format: 0 }],
  // It fails when the lab catches up with the clock, after the terminal is there.
  ['that is damaged', { start: 0, replsets: { rs0: { name: 'rs0', primary: 7, settled: 0 } } }],
] as const) {
  test(`a saved lab ${what} starts from the beginning`, async ({ page }) => {
    await open(page, 'replica-set');
    await run(page, 'echo one', 'one');
    await expect(saving(page)).toBeVisible();
    await edit(page, change);
    await open(page, 'replica-set');
    const says = 'This lab has changed since you were here, so it starts from the beginning.';
    await expect(saving(page)).toHaveText(says);
    await expect(screen(page)).not.toContainText('one');
    await page.waitForTimeout(300);
    await expect(saving(page)).toHaveText(says);
    await run(page, 'echo two', 'two');
    await expect(saving(page)).toHaveText('Saved in this browser');
    await page.reload();
    await expect(screen(page)).toContainText('two');
  });
}
