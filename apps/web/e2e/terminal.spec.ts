import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

/** The two labs in a laptop window: that they load, type, and can be used by keyboard. */

const screen = (page: Page) => page.locator('.term-window:not([hidden]) .xterm-rows');
const input = (page: Page) => page.getByRole('textbox', { name: /^Terminal on/ });
const card = (page: Page, name: string) =>
  page
    .getByRole('group', { name: 'Servers' })
    .getByRole('button', { name: new RegExp(`^${name}`) });
const picker = (page: Page) => page.getByRole('combobox', { name: /^Lab/ });

async function open(page: Page, scenario: string) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    // The site has no icon yet, and Chromium asks for one.
    if (m.type() === 'error' && !m.location().url.endsWith('/favicon.ico')) errors.push(m.text());
  });
  await page.goto(`/play/${scenario}`);
  await expect(screen(page)).toContainText('$');
  return errors;
}

async function type(page: Page, line: string) {
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
}

async function expectNoViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual([]);
}

test('runs commands, completes with Tab and explains a mistake', async ({ page }) => {
  const errors = await open(page, 'install');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Install MongoDB/);
  await page.locator('.term-box').click();
  await page.keyboard.type('cat /etc/yum.re');
  await page.keyboard.press('Tab');
  await expect(screen(page)).toContainText('cat /etc/yum.repos.d/');
  await page.keyboard.press('Control+u');
  await type(page, 'echo hi >> /etc/hosts');
  await expect(screen(page)).toContainText('-bash: /etc/hosts: Permission denied');
  await expect(page.locator('.step-note')).toContainText("cloud-user can't write to /etc/hosts.");
  await page.getByRole('button', { name: 'View note' }).click();
  await expect(page.getByRole('tabpanel', { name: /^Notes/ })).toContainText('sudo tee -a');
  await expect(page.getByRole('log')).toContainText('Lab note: cloud-user can');
  await expectNoViolations(page);
  expect(errors).toEqual([]);
});

test('prints a slow command in its own time, and asks its question', async ({ page }) => {
  await open(page, 'install');
  await page.locator('.term-box').click();
  await type(page, 'sudo yum install make');
  await expect(screen(page)).toContainText('Is this ok [y/N]:');
  await type(page, 'y');
  await expect(screen(page)).toContainText('Running transaction');
  await expect(screen(page)).not.toContainText('Complete!');
  // Any key shows the rest.
  await page.keyboard.press('Escape');
  await expect(screen(page)).toContainText('Complete!', { timeout: 500 });
});

test('copies a long command as one line, and pastes it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, 'install');
  const box = page.locator('.term-box');
  await box.click();
  const long = `echo ${'abcdefghi '.repeat(14)}end`;
  await page.keyboard.type(long);
  await box.click({ clickCount: 3, position: { x: 40, y: 14 } });
  await page.keyboard.press('Control+c');
  const copied = () => page.evaluate(() => navigator.clipboard.readText());
  await expect.poll(copied).toContain(long);
  expect(await copied()).not.toContain('\n');
  // With nothing selected, Ctrl+C is the terminal's again.
  await page.keyboard.press('Control+c');
  await expect(screen(page)).toContainText('^C');
  await page.evaluate(() => navigator.clipboard.writeText('echo one\necho two\n'));
  await page.keyboard.press('Control+v');
  await expect(screen(page)).toContainText('echo two');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('log')).toContainText('one\ntwo');
});

test('works with the keyboard alone', async ({ page }) => {
  await open(page, 'install');
  await page.getByRole('button', { name: 'Transcript' }).focus();
  await page.keyboard.press('Tab');
  await expect(card(page, 'mongodb0')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(input(page)).toBeFocused();
  await expect(input(page)).toHaveAccessibleName('Terminal on mongodb0');
  await type(page, 'echo $((');
  await page.keyboard.type('whoam');
  await page.keyboard.press('Tab');
  await expect(input(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(screen(page)).toContainText('cloud-user');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+Tab');
  await expect(card(page, 'mongodb0')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button', { name: 'Transcript' })).toBeFocused();

  await page.keyboard.press('Enter');
  const transcript = page.getByRole('dialog', { name: 'Transcript' });
  await expect(transcript).toContainText('$ whoami\ncloud-user');
  await expectNoViolations(page);
  await page.keyboard.press('Escape');
  await expect(transcript).toBeHidden();
  await expect(page.getByRole('button', { name: 'Transcript' })).toBeFocused();
});

test('shows on the cards what the commands did', async ({ page }) => {
  await open(page, 'replica-set');
  const first = card(page, 'mongodb0');
  await expect(first).toContainText('Your session');
  await expect(first).toContainText('mongod running');
  await expect(first).toContainText('27017 blocked by the firewall');
  await page.locator('.term-box').click();
  await type(page, 'sudo firewall-cmd --zone=internal --add-source=10.0.0.0/24');
  await type(page, 'sudo firewall-cmd --zone=internal --add-port=27017/tcp');
  await expect(first).toContainText('27017 on localhost only');
  await expect(card(page, 'mongodb1')).toContainText('27017 blocked by the firewall');
  await expect(page.getByRole('log')).toContainText('mongodb0: 27017 on localhost only.');
  await type(page, 'exit');
  await expect(page.locator('.term-title')).toHaveText('Your laptop');
  await expect(first).not.toContainText('Your session');
  await first.click();
  await expect(screen(page)).toContainText('$');
  await expect(input(page)).toHaveAccessibleName('Terminal on mongodb0');
});

test('goes to another lab with the keyboard, and keeps the one it left', async ({ page }) => {
  const errors = await open(page, 'install');
  await page.locator('.term-box').click();
  await type(page, 'echo still here');
  await page.keyboard.type('half a line');
  await picker(page).focus();
  await page.keyboard.press('ArrowDown');
  await expect(picker(page)).toHaveAttribute('aria-expanded', 'true');
  await expectNoViolations(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toBeHidden();

  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/play\/replica-set$/);
  await expect(picker(page)).toBeFocused();
  await expect(picker(page)).toContainText('Deploy a replica set');
  await expect(card(page, 'mongodb2')).toBeVisible();
  await expect(screen(page)).toContainText('@localhost');

  await page.getByRole('link', { name: 'About' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/About/);
  await page.goBack();
  await expect(card(page, 'mongodb2')).toBeVisible();
  await picker(page).click();
  await page.getByRole('option', { name: /^Install MongoDB/ }).click();
  await expect(screen(page)).toContainText('still here');
  await expect(screen(page)).toContainText('half a line');
  await page.locator('.term-box').click();
  await page.keyboard.press('Control+u');
  await type(page, 'echo and it types');
  await expect(page.getByRole('log')).toContainText('and it types');
  expect(errors).toEqual([]);
});

test('shows the lab chosen while its page is on the way', async ({ page }) => {
  await open(page, 'install');
  let arrive = () => {};
  const held = new Promise<void>((done) => (arrive = done));
  await page.route(/replica-set.*\.txt/, async (route) => {
    await held;
    await route.continue();
  });
  await picker(page).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  // Tab closes the list and stays in this lab.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Reset' })).toBeFocused();
  await expect(page.getByRole('listbox')).toBeHidden();
  await expect(picker(page)).toContainText('Install MongoDB');

  await picker(page).click();
  await page.getByRole('option', { name: /^Deploy/ }).click();
  await expect(picker(page)).toContainText('Deploy a replica set');
  await expect(page).toHaveURL(/install$/);
  arrive();
  await expect(card(page, 'mongodb2')).toBeVisible();
});

test('leaves room for the question before a reset, and never moves the terminal', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await open(page, 'replica-set');
  const top = async () => (await page.locator('.term').boundingBox())!.y;
  const before = await top();
  await page.locator('.term-box').click();
  await type(page, 'sudo systemctl stop firewalld');
  await expect(card(page, 'mongodb0')).toContainText('on localhost only');
  expect(await top()).toBe(before);
  await page.getByRole('button', { name: 'Reset' }).click();
  const question = (await page.getByText('Start this lab again?').boundingBox())!;
  const box = (await picker(page).boundingBox())!;
  expect(question.x).toBeGreaterThan(box.x + box.width);
});

test('starts a lab again, after asking', async ({ page }) => {
  await open(page, 'install');
  await page.locator('.term-box').click();
  await type(page, 'echo x >> /etc/hosts');
  await page.getByRole('tab', { name: /^Notes/ }).click();
  const notes = page.getByRole('tabpanel', { name: /^Notes/ });
  await expect(notes).toContainText('sudo tee -a');
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expectNoViolations(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Reset' })).toBeFocused();
  await expect(screen(page)).toContainText('/etc/hosts');

  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Start again' }).click();
  await expect(screen(page)).not.toContainText('/etc/hosts');
  await expect(notes).not.toContainText('sudo tee -a');
  await expect(input(page)).toBeFocused();
  await type(page, 'whoami');
  const log = page.getByRole('log');
  await expect(log.locator('p')).toHaveText(['The lab started again.', 'cloud-user']);

  // A screen reader says a paragraph when it is new on the page, so the second time needs one too.
  const old = await log.locator('p').first().elementHandle();
  await page.getByRole('button', { name: 'Reset' }).click();
  await page.getByRole('button', { name: 'Start again' }).click();
  await expect(log.locator('p')).toHaveText(['The lab started again.']);
  expect(await old!.evaluate((p) => p.isConnected)).toBe(false);
});

test('has a link that skips to the terminal', async ({ page }) => {
  await open(page, 'install');
  await page.getByRole('navigation').getByRole('link').last().focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to the terminal' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(input(page)).toBeFocused();
});

test.describe('in dark mode', () => {
  test.use({ colorScheme: 'dark' });

  test('keeps a terminal for each replica set server', async ({ page }) => {
    const errors = await open(page, 'replica-set');
    await page.locator('.term-box').click();
    await type(page, 'echo first');
    const second = card(page, 'mongodb1');
    await second.click();
    await expect(second).toHaveAttribute('aria-pressed', 'true');
    await expect(input(page)).toHaveAccessibleName('Terminal on mongodb1');
    await expect(screen(page)).not.toContainText('first');
    // A click on a server leaves the focus in its terminal.
    await type(page, 'su -');
    await expect(card(page, 'mongodb0')).toBeDisabled();
    await expectNoViolations(page);
    await page.keyboard.press('Control+c');
    await card(page, 'mongodb0').click();
    await expect(screen(page)).toContainText('first');
    expect(errors).toEqual([]);
  });
});
