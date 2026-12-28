import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

/** The list of the learner's labs, and the ways back to a lab from there and the home page. */

const INSTALL = 'Install MongoDB Community on RHEL 9';
const REPLICA_SET = 'Deploy a replica set';

const lab = (page: Page, title: string) =>
  page.getByRole('main').getByRole('listitem').filter({ hasText: title });
const screen = (page: Page) => page.locator('.term-window:not([hidden]) .xterm-rows');
/** The home page's first button. */
const first = (page: Page) => page.locator('.intro-text .btn').first();

/** What the browser has about the saved labs before the site is opened. */
const known = (page: Page, labs: unknown) =>
  page.addInitScript(
    (text) => localStorage.setItem('mongodb-playground', text),
    JSON.stringify({ tour: 'skipped', labs }),
  );

/** Opens the install lab and does its first step. */
async function firstStep(page: Page) {
  await page.goto('/play/install');
  await expect(screen(page)).toContainText('$');
  const command = await page.locator('.step-card .cmd code').first().textContent();
  await page.locator('.term-box').click();
  await page.keyboard.insertText(command!);
  await page.keyboard.press('Enter');
  await expect(page.locator('.saving')).toHaveText('Saved in this browser');
}

test('shows how far each lab is, and leads back to it', async ({ page }) => {
  await page.goto('/play');
  await expect(lab(page, INSTALL)).toContainText('Not started');
  await expect(lab(page, INSTALL).getByRole('button')).toHaveCount(0);
  await expect(lab(page, INSTALL).getByRole('link', { name: /^Start/ })).toBeVisible();
  await firstStep(page);

  await page.getByRole('link', { name: 'Playground', exact: true }).click();
  await expect(lab(page, INSTALL)).toContainText('Step 2 of 8');
  await expect(lab(page, REPLICA_SET)).toContainText('Not started');
  await page.reload();
  await lab(page, INSTALL)
    .getByRole('link', { name: /^Continue/ })
    .click();
  await expect(screen(page)).toContainText('repo.mongodb.org');

  await page.getByRole('link', { name: 'Home' }).click();
  await expect(lab(page, INSTALL)).toContainText('Step 2 of 8');
  await expect(first(page)).toHaveText(`Continue: ${INSTALL}`);
  await first(page).click();
  await expect(page).toHaveURL(/\/play\/install$/);
});

test('Reset asks, and ends the lab in every tab', async ({ page, context }) => {
  await firstStep(page);
  const list = await context.newPage();
  await list.goto('/play');
  const item = lab(list, INSTALL);
  const below = list.getByText('Labs are saved in this browser only');
  const before = await below.boundingBox();
  await item.getByRole('button', { name: /^Reset/ }).click();
  await expect(item.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expect(item.getByRole('link', { name: /^Continue/ })).toBeHidden();
  expect(await below.boundingBox()).toEqual(before);
  await list.keyboard.press('Escape');
  await expect(item.getByRole('button', { name: /^Reset/ })).toBeFocused();
  await expect(item).toContainText('Step 2 of 8');

  await list.keyboard.press('Enter');
  await item.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(item).toContainText('Not started');
  await expect(item.getByRole('link', { name: /^Start/ })).toBeFocused();

  // The first tab still has the lab, and can't save it again.
  await page.locator('.term-box').click();
  await page.keyboard.type('echo still here');
  await page.keyboard.press('Enter');
  await expect(page.locator('.term-wait')).toContainText('You opened or reset this lab');
  await expect(page.locator('.lab-panel')).toBeHidden();
  await list.reload();
  await expect(item).toContainText('Not started');
  await page.getByRole('button', { name: 'Continue here' }).click();
  await expect(screen(page)).toContainText('$');
  await expect(screen(page)).not.toContainText('repo.mongodb.org');
});

test('Reset ends a lab that this tab left', async ({ page }) => {
  await firstStep(page);
  await page.getByRole('link', { name: 'Playground', exact: true }).click();
  await lab(page, INSTALL)
    .getByRole('button', { name: /^Reset/ })
    .click();
  await lab(page, INSTALL).getByRole('button', { name: 'Reset', exact: true }).click();
  await lab(page, INSTALL)
    .getByRole('link', { name: /^Start/ })
    .click();
  await expect(screen(page)).toContainText('$');
  await expect(screen(page)).not.toContainText('repo.mongodb.org');
});

const done = { step: null, percent: 100 };
const LABS = ['install', 'mongod-conf', 'create-user', 'os-config', 'replica-set'];
for (const [what, labs, text, href] of [
  ['no lab', {}, 'Start the first lab', '/play/install'],
  ['a finished one', { install: done }, 'Start the next lab', '/play/mongod-conf'],
  [
    'only finished ones',
    Object.fromEntries(LABS.map((id) => [id, done])),
    'Go to your labs',
    '/play',
  ],
  [
    'two, by the one used last',
    { 'replica-set': { step: 3, percent: 9 }, install: { step: 2, percent: 12 } },
    `Continue: ${INSTALL}`,
    '/play/install',
  ],
  ['a lab the site no longer has', { gone: 'unknown' }, 'Start the first lab', '/play/install'],
] as const) {
  test(`the home page leads on from ${what}`, async ({ page }) => {
    await known(page, labs);
    await page.goto('/');
    await expect(first(page)).toHaveText(text);
    await expect(first(page)).toHaveAttribute('href', href);
  });
}

test('the lab used last is the one to continue', async ({ page }) => {
  const use = async (id: string) => {
    await page.goto(`/play/${id}`);
    await expect(screen(page)).toContainText('$');
    await page.locator('.term-box').click();
    await page.keyboard.type('echo');
    await page.keyboard.press('Enter');
    await expect(page.locator('.saving')).toHaveText('Saved in this browser');
    await page.getByRole('link', { name: 'Home' }).click();
  };
  await use('install');
  await expect(first(page)).toHaveText(`Continue: ${INSTALL}`);
  await use('replica-set');
  await expect(first(page)).toHaveText(`Continue: ${REPLICA_SET}`);
  await expect(lab(page, REPLICA_SET)).toContainText('11 steps. Step 1 of 11 on mongodb0');
  await use('install');
  await expect(first(page)).toHaveText(`Continue: ${INSTALL}`);
});

test('a lab that went on in another tab opens from the list as it is now', async ({
  page,
  context,
}) => {
  await firstStep(page);
  await page.getByRole('link', { name: 'Playground', exact: true }).click();
  const other = await context.newPage();
  await other.goto('/play/install');
  await expect(screen(other)).toContainText('repo.mongodb.org');
  await other.locator('.term-box').click();
  await other.keyboard.type('echo from the other tab');
  await other.keyboard.press('Enter');
  await expect(other.locator('.saving')).toBeVisible();
  await other.waitForTimeout(300);
  await other.close();
  await lab(page, INSTALL)
    .getByRole('link', { name: /^Continue/ })
    .click();
  await expect(screen(page)).toContainText('from the other tab');
  await expect(page.locator('.term-wait')).toHaveCount(0);

  // After a reset in another tab, Start starts it.
  await page.getByRole('link', { name: 'Playground', exact: true }).click();
  const list = await context.newPage();
  await list.goto('/play');
  await lab(list, INSTALL)
    .getByRole('button', { name: /^Reset/ })
    .click();
  await lab(list, INSTALL).getByRole('button', { name: 'Reset', exact: true }).click();
  await lab(page, INSTALL)
    .getByRole('link', { name: /^Start/ })
    .click();
  await expect(screen(page)).toContainText('$');
  await expect(screen(page)).not.toContainText('repo.mongodb.org');
  await expect(page.getByRole('button', { name: 'Continue here' })).toHaveCount(0);
});

test('a finished lab can be opened again', async ({ page }) => {
  await known(page, { install: done });
  await page.goto('/play');
  await expect(lab(page, INSTALL)).toContainText('Complete');
  await expect(lab(page, INSTALL).getByRole('link', { name: /^Open/ })).toBeVisible();
});

test('knows the labs that the first version saved', async ({ page }) => {
  await firstStep(page);
  await page.goto('/about');
  await page.evaluate(() =>
    localStorage.setItem('mongodb-playground', JSON.stringify({ saved: ['install'] })),
  );
  await page.goto('/play');
  await expect(lab(page, INSTALL)).toContainText('Started');
  await lab(page, INSTALL)
    .getByRole('link', { name: /^Continue/ })
    .click();
  await expect(screen(page)).toContainText('repo.mongodb.org');
  await page.getByRole('link', { name: 'Playground', exact: true }).click();
  await expect(lab(page, INSTALL)).toContainText('Step 2 of 8');
});

test('says nothing of a saved lab before the page knows it', async ({ page }) => {
  await known(page, { install: { step: 2, percent: 12 } });
  let go = () => {};
  const wait = new Promise<void>((resolve) => (go = resolve));
  await page.route('**/*.js', async (route) => {
    await wait;
    await route.continue();
  });
  await page.goto('/play', { waitUntil: 'commit' });
  await expect(page.getByRole('heading', { name: INSTALL })).toBeVisible();
  await expect(page.getByText('Not started').first()).toBeHidden();
  go();
  await expect(lab(page, INSTALL)).toContainText('Step 2 of 8');
});

test('the menu is short, and the footer has the rest', async ({ page }) => {
  await page.goto('/play');
  await expect(page.getByRole('navigation').getByRole('link')).toHaveText([
    'Home',
    'Modules',
    'Playground',
    'About',
  ]);
  const footer = page.getByRole('contentinfo');
  await footer.getByRole('link', { name: 'Licensing' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Licensing');
  await footer.getByRole('link', { name: 'Privacy' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Privacy');
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`has no accessibility problems in ${colorScheme}, and fits every window`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await known(page, { install: { step: 5, percent: 50 } });
    for (const path of ['/play', '/']) {
      await page.goto(path);
      await expect(lab(page, INSTALL)).toContainText('Step 5 of 8');
      if (path === '/play') await lab(page, INSTALL).getByRole('button').click();
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations.map((v) => v.id)).toEqual([]);
      for (const width of [1280, 1024, 320]) {
        await page.setViewportSize({ width, height: 800 });
        const over = () =>
          page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(await over(), `${path} at ${width}`).toBeLessThanOrEqual(0);
      }
      await page.setViewportSize({ width: 1280, height: 800 });
    }
  });
}
