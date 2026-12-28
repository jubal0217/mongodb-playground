import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

/** What the labs with one server add to the terminal: passwords, and a restart of the server. */

const screen = (page: Page) => page.locator('.term-window:not([hidden]) .xterm-rows');
const rows = (page: Page) =>
  screen(page)
    .locator('> div')
    .allInnerTexts()
    .then((all) => all.map((row) => row.replace(/\u00a0/g, ' ').trimEnd()).filter(Boolean));

async function open(page: Page, scenario: string) {
  await page.goto(`/play/${scenario}`);
  await expect(screen(page)).toContainText('$');
  await page.locator('.term-box').click();
}

async function run(page: Page, line: string, shows: string) {
  await page.keyboard.insertText(line);
  await page.keyboard.press('Enter');
  await expect(screen(page)).toContainText(shows);
}

/** Everything the browser keeps for this site, as text. */
const kept = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        indexedDB.open('mongodb-playground').onsuccess = (e) => {
          const db = (e.target as IDBOpenDBRequest).result;
          db.transaction('labs').objectStore('labs').getAll().onsuccess = (got) => {
            db.close();
            const { result } = got.target as IDBRequest<unknown[]>;
            resolve(JSON.stringify([result, { ...localStorage }]));
          };
        };
      }),
  );

test('a password shows as stars, and the browser never saves it', async ({ page }) => {
  await open(page, 'create-user');
  await run(page, 'mongosh --quiet', 'test>');
  await run(page, 'use admin', 'admin>');
  const create = 'db.createUser({ user: "ann", pwd: passwordPrompt(), roles: ["root"] })';
  await run(page, create, 'Enter password');
  await page.keyboard.type('hunter2');
  await expect.poll(async () => (await rows(page)).at(-1)).toBe('*******');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await rows(page)).at(-2)).toBe('*******{ ok: 1 }');
  await run(page, 'exit', '$');
  await run(page, 'mongosh --quiet -u ann -p', 'Enter password:');
  await page.keyboard.type('hunter2');
  await expect.poll(async () => (await rows(page)).at(-1)).toBe('Enter password: *******');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await rows(page)).at(-1)).toBe('test>');

  await expect(page.locator('.saving')).toHaveText('Saved in this browser');
  const saved = await kept(page);
  expect(saved).toContain('passwordPrompt()');
  expect(saved).toContain('storedKey');
  expect(saved).not.toContain('hunter2');
  expect(await page.locator('body').innerText()).not.toContain('hunter2');
});

test('a restart of the server ends the login, and the hint leads back', async ({ page }) => {
  await open(page, 'os-config');
  await run(page, 'sudo sysctl -w vm.swappiness=1', 'vm.swappiness = 1');
  await run(page, 'sudo reboot', 'you@laptop:~$');
  await page.getByRole('button', { name: 'Need a hint?' }).click();
  await expect(page.locator('.lab-panel')).toContainText('This is your laptop');
  await expect(page.locator('.lab-panel')).toContainText('ssh cloud-user@10.0.0.10');
  await page.locator('.term-box').click();
  await run(page, 'ssh cloud-user@10.0.0.10', 'Last login');
  await run(page, 'sysctl vm.swappiness', 'vm.swappiness = 30');
});
