import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

/** The modules and their lessons: what they look like, and the ways between them and the labs. */

const LESSONS = [
  '/modules/standalone/install',
  '/modules/standalone/settings',
  '/modules/standalone/access-control',
  '/modules/os-config/memory',
  '/modules/os-config/system-checks',
  '/modules/replica-set/overview',
  '/modules/replica-set/prepare',
  '/modules/replica-set/start',
];
const PAGES = [
  '/modules',
  '/modules/standalone',
  '/modules/os-config',
  '/modules/replica-set',
  ...LESSONS,
];

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const path of PAGES) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`${path} has no accessibility problems in ${colorScheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await page.goto(path);
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual(
        [],
      );
    });
  }
}

test('nothing is wider than the window, down to 400% zoom', async ({ page }) => {
  // 1280 pixels at 100%, 125% and 400%.
  for (const width of [1280, 1024, 320]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of PAGES) {
      await page.goto(path);
      expect(await overflow(page), `${path} at ${width}`).toBeLessThanOrEqual(0);
    }
  }
});

test('a terminal block has room for 80 columns', async ({ page }) => {
  await page.goto(LESSONS[0]!);
  const block = page.locator('.shot').first();
  const lines = await block.evaluate((el) => {
    const line = el.querySelector<HTMLElement>('.shot-line')!;
    line.textContent = 'm'.repeat(80);
    const full = line.offsetHeight;
    line.textContent = 'm';
    return full / line.offsetHeight;
  });
  expect(lines).toBe(1);
});

test('every link inside the site leads somewhere', async ({ page, request }) => {
  const seen = new Map<string, string>();
  for (const path of ['/', '/play', ...PAGES]) {
    await page.goto(path);
    const links = await page
      .locator('a[href]')
      .evaluateAll((all) =>
        all.map((a) => a.getAttribute('href')!).filter((href) => /^[/#]/.test(href)),
      );
    for (const href of links) seen.set(href.startsWith('#') ? path + href : href, path);
  }
  expect(seen.size).toBeGreaterThan(20);
  for (const [href, from] of seen) {
    const [path, id] = href.split('#') as [string, string?];
    const answer = await request.get(path);
    expect(answer.status(), `${href} on ${from}`).toBe(200);
    if (id) expect(await answer.text(), `${href} on ${from}`).toContain(`id="${id}"`);
  }
});

test('the list of sections works with the keyboard, and the header covers no heading', async ({
  page,
}) => {
  await page.goto('/modules/replica-set/start');
  const link = page
    .getByRole('navigation', { name: 'In this lesson' })
    .getByRole('link', { name: 'When the primary stops' });
  await link.focus();
  await page.keyboard.press('Enter');
  const heading = page.getByRole('heading', { name: 'When the primary stops' });
  await expect(heading).toBeInViewport();
  const header = (await page.getByRole('banner').boundingBox())!;
  await expect
    .poll(async () => (await heading.boundingBox())!.y)
    .toBeGreaterThanOrEqual(header.y + header.height);
  // The next Tab goes on from that section.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: /ten seconds/ })).toBeFocused();
});

test('leads from the menu through a module to its lab, and back to the lab as it was', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Main' }).getByText('Modules').click();
  await page.getByRole('link', { name: 'Replica set', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Replica set');
  await page.getByRole('link', { name: 'What a replica set does' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What a replica set does');
  await page.getByRole('link', { name: 'Next lesson: Get three servers ready' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Get three servers ready');
  await page.getByRole('link', { name: 'Practise it in the lab' }).click();
  const terminal = page.locator('.term-window:not([hidden]) .xterm-rows');
  await expect(terminal).toContainText('$');
  await page.locator('.term-window:not([hidden]) textarea').focus();
  await page.keyboard.type('uptime\n');
  await expect(terminal).toContainText('load average');

  await page.getByRole('tab', { name: 'About' }).click();
  await page
    .getByRole('tabpanel', { name: 'About' })
    .getByRole('link', { name: 'Start the set and check it' })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Start the set and check it');
  await page.getByRole('link', { name: 'Practise it in the lab' }).click();
  await expect(terminal).toContainText('load average');
});
