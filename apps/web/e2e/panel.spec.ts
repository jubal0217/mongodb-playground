import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

/** The panel beside the terminal: a learner who only does what it says finishes both labs. */

const card = (page: Page) => page.locator('.step-card');
const tab = (page: Page, name: RegExp) => page.getByRole('tab', { name });
const server = (page: Page, name: string) =>
  page
    .getByRole('group', { name: 'Servers' })
    .getByRole('button', { name: new RegExp(`^${name}`) });
const log = (page: Page) => page.getByRole('log');

async function open(page: Page, scenario: string) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`/play/${scenario}`);
  await expect(page.locator('.term-window:not([hidden]) .xterm-rows')).toContainText('$');
  return errors;
}

/** Puts a command in the terminal as a paste, and runs it. */
async function run(page: Page, command: string) {
  await page.locator('.term-window:not([hidden]) textarea').evaluate((el, text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    el.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, command);
  await page.locator('.term-window:not([hidden]) textarea').focus();
  await page.keyboard.press('Enter');
}

async function expectNoViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual([]);
}

/** Does the one thing the open card asks for. False when the lab is complete. */
async function follow(page: Page): Promise<boolean> {
  if (await page.getByRole('heading', { name: 'Lab complete' }).isVisible()) return false;
  const next = card(page).getByRole('button', { name: /^Next step/ });
  if (await next.isVisible()) {
    await next.click();
    return true;
  }
  const first = card(page).locator('.step-first');
  if (await first.isVisible()) {
    const text = await first.innerText();
    const command = first.locator('code');
    if (await command.isVisible()) await run(page, (await command.textContent())!);
    else await server(page, /(mongodb\d)/.exec(text)![1]!).click();
    return true;
  }
  const ask = card(page).getByRole('button', { name: 'Need a hint?' });
  if (await ask.isVisible()) await ask.click();
  // The lab's clock can finish the last step by itself, and then no command is marked any more.
  const marked = card(page).locator('.cmd[data-marked] code');
  const command = await marked.textContent({ timeout: 2000 }).catch(() => null);
  if (!command) return true;
  await run(page, command);
  // Until the members have elected a primary, there is nothing to do but ask again.
  if (command.includes('rs.status')) await page.waitForTimeout(500);
  return true;
}

test.describe('followed to the end', () => {
  // Output isn't paced then, so the labs take seconds.
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  for (const [scenario, built, steps, proof] of [
    ['install', 'MongoDB 9.0 runs on your RHEL 9 server.', 8, 'mongod 9.0.9, listening on'],
    ['replica-set', 'Your replica set rs0 runs on three servers.', 11, 'is PRIMARY'],
  ] as const) {
    test(`${scenario} is finished by doing what the card says`, async ({ page }) => {
      test.slow();
      const errors = await open(page, scenario);
      for (let n = 0; await follow(page); n++) {
        expect(n, await card(page).innerText()).toBeLessThan(120);
      }
      const summary = page.getByRole('region', { name: 'Lab complete' });
      await expect(summary).toContainText(built);
      await expect(summary).toContainText(proof);
      await expect(summary).toContainText(`${steps} steps`);
      await expect(page.getByText(`All ${steps} steps done`)).toBeVisible();
      await expect(log(page)).toContainText('Lab complete.');
      await expectNoViolations(page);

      // A finished lab stays finished.
      await run(page, 'exit');
      await run(page, 'sudo systemctl stop mongod');
      await expect(server(page, 'mongodb0')).toContainText('mongod stopped');
      await expect(page.getByText(`All ${steps} steps done`)).toBeVisible();
      await summary.getByRole('button', { name: 'Back to the steps' }).click();
      await expect(summary).toBeHidden();
      await expect(card(page).getByRole('heading', { level: 2 })).toBeFocused();
      await page.getByRole('button', { name: /view the summary/ }).click();
      await expect(summary.getByRole('heading', { name: 'Lab complete' })).toBeFocused();
      expect(errors).toEqual([]);
    });
  }
});

test('shows the summary when the learner is back at the steps', async ({ page }) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, 'install');
  // The last command is left for later.
  while (!(await page.getByText('Step 8 of 8').isVisible())) await follow(page);
  while (
    await card(page)
      .getByRole('button', { name: /^Next step/ })
      .isVisible()
  ) {
    await follow(page);
  }
  await tab(page, /^Notes/).click();
  await run(page, 'db.runCommand( { serverStatus: 1, none: 1, mem: 1 } )');
  await expect(tab(page, /^Steps/)).toHaveAccessibleName('Steps lab complete');
  await expect(page.getByRole('heading', { name: 'Lab complete' })).toBeHidden();
  // The tour shows the steps, but the learner looks at the tour.
  await page.getByRole('button', { name: 'Take the tour' }).click();
  await expect(page.locator('dialog.tour')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tab(page, /^Steps/)).toHaveAccessibleName('Steps lab complete');
  await tab(page, /^Steps/).click();
  await expect(page.getByRole('heading', { name: 'Lab complete' })).toBeInViewport();
  await tab(page, /^Notes/).click();
  await expect(tab(page, /^Steps/)).toHaveAccessibleName('Steps');
});

test('hint, typed in the terminal, shows the hint in the card too', async ({ page }) => {
  await open(page, 'install');
  await page.getByRole('button', { name: /Before you start/ }).click();
  await page.getByRole('button', { name: /Check the platform/ }).click();
  await expect(card(page)).toContainText('x86_64');
  await expect(card(page).getByRole('button', { name: /^Go to the current step/ })).toBeVisible();
  await run(page, 'hint');
  await expect(card(page)).toContainText('1. Configure the repository');
  await expect(card(page).locator('.cmd[data-marked]')).toContainText('sudo tee');
  await expect(log(page)).toContainText("Add MongoDB's repository.");
});

test('says which server a step is on, and the card follows the terminal', async ({ page }) => {
  await open(page, 'replica-set');
  await page.getByRole('button', { name: /Initiate the replica set/ }).click();
  await server(page, 'mongodb1').click();
  await expect(card(page)).toContainText('On mongodb0');
  await page.getByRole('button', { name: /^1 Set the server.s hostname/ }).click();
  await expect(card(page)).toContainText('On mongodb1');
  await expect(card(page).locator('code').first()).toContainText('mongodb1.example.net');
  // mongosh open where a shell command is needed: the way out shows without asking.
  await run(page, 'mongosh --quiet');
  await expect(card(page).locator('.step-first')).toContainText('Leave mongosh');
  await expectNoViolations(page);
});

test('copies a command, and the next key goes to the terminal', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, 'replica-set');
  await card(page).getByRole('button', { name: 'Copy the command' }).click();
  await expect(card(page).getByRole('button', { name: 'Copied' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: /^Terminal on/ })).toBeFocused();
  await page.keyboard.press('Control+v');
  await page.keyboard.press('Enter');
  await expect(card(page)).toContainText('Done');
  await expect(card(page).getByRole('button', { name: /^Next step: Resolve/ })).toBeVisible();
  await expect(log(page)).toContainText("Step done on mongodb0: Set the server's hostname.");
});

test('works with the keyboard alone', async ({ page }) => {
  await open(page, 'install');
  await page.getByRole('link', { name: 'Skip to the steps' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(tab(page, /^Steps/)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(tab(page, /^Notes/)).toBeFocused();
  await expect(page.getByRole('tabpanel')).toContainText('a note shows up here');
  await page.keyboard.press('End');
  await expect(page.getByRole('tabpanel', { name: 'About' })).toContainText('Goal');
  await expectNoViolations(page);
  await page.keyboard.press('ArrowRight');
  await expect(tab(page, /^Steps/)).toHaveAttribute('aria-selected', 'true');

  // The button goes away once the hint shows, and the hint gets the focus.
  await card(page).getByRole('button', { name: 'Need a hint?' }).focus();
  await page.keyboard.press('Enter');
  await expect(card(page).locator('.step-hint p')).toBeFocused();
  await page.getByRole('button', { name: /Before you start/ }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: /Check the platform/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Check the platform' })).toBeFocused();

  await page.getByRole('button', { name: 'Hide' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Show the steps' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Hide' })).toBeFocused();
});

test('counts new mistakes, and leads to the note', async ({ page }) => {
  await open(page, 'install');
  await run(page, 'echo x >> /etc/hosts');
  await expect(tab(page, /^Notes/)).toHaveAccessibleName('Notes 1 new');
  await card(page).getByRole('button', { name: 'View note' }).click();
  await expect(page.getByRole('tabpanel').getByRole('listitem')).toBeFocused();
  await expect(tab(page, /^Notes/)).toHaveAccessibleName('Notes');
  await tab(page, /^Steps/).click();
  await expect(card(page).locator('.step-note')).toBeHidden();
});

test('gives the terminal the whole width while it is hidden, in the next lab too', async ({
  page,
}) => {
  await open(page, 'replica-set');
  const width = async () => (await page.locator('.term').boundingBox())!.width;
  const beside = await width();
  await page.getByRole('button', { name: 'Hide' }).click();
  await expect(page.getByRole('region', { name: 'Lab panel' })).toBeHidden();
  expect(await width()).toBeGreaterThan(beside + 400);
  await expect(page.getByText('Step 1 of 11 on mongodb0:')).toBeVisible();
  await page.getByRole('link', { name: 'Skip to the steps' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Show the steps' })).toBeFocused();
  await run(page, 'echo x >> /etc/hosts');
  await expect(page.getByText('1 new note')).toBeVisible();
  await expectNoViolations(page);
  await page.getByRole('combobox', { name: /^Lab/ }).click();
  await page.getByRole('option', { name: /^Install MongoDB/ }).click();
  await expect(page.getByText('Step 1 of 8:')).toBeVisible();
  await page.getByRole('button', { name: 'Show the steps' }).click();
  await expect(card(page)).toBeVisible();
});

test('has the first step in view down to its hint button', async ({ page }) => {
  await open(page, 'install');
  const panel = (await page.getByRole('region', { name: 'Lab panel' }).boundingBox())!;
  const hint = (await card(page).getByRole('button', { name: 'Need a hint?' }).boundingBox())!;
  expect(hint.y + hint.height).toBeLessThan(panel.y + panel.height);
});

test('keeps 80 columns beside the panel in a 1280 pixel window', async ({ page }) => {
  await open(page, 'install');
  await run(page, `echo ${'='.repeat(79)}x`);
  // In a narrower terminal the x would be on the next row.
  const rows = page.locator('.term-window:not([hidden]) .xterm-rows > div');
  await expect(rows.filter({ hasText: /^={79}x/ })).toHaveCount(1);
  expect((await page.getByRole('region', { name: 'Lab panel' }).boundingBox())!.width).toBe(440);
});

test.describe('in dark mode', () => {
  test.use({ colorScheme: 'dark' });

  test('folds the optional steps away until they are wanted', async ({ page }) => {
    await open(page, 'install');
    const group = page.getByRole('button', { name: /^SELinux policy \(optional\)/ });
    await expect(group).toHaveAttribute('aria-expanded', 'false');
    await group.click();
    await page.getByRole('button', { name: 'Build the policy' }).click();
    await expect(card(page)).toContainText('Optional');
    await group.click();
    await expect(card(page)).toBeHidden();
    await group.click();
    await card(page).getByText('Why').click();
    await expect(card(page)).toContainText('Where it comes from');
    await expect(
      card(page)
        .getByRole('link', { name: /Build the policy/ })
        .first(),
    ).toBeVisible();
    await expectNoViolations(page);
    await tab(page, /^About/).click();
    await expectNoViolations(page);
  });
});

test('the home page and the menu lead to the labs', async ({ page }) => {
  await page.goto('/');
  await expectNoViolations(page);
  await page.getByRole('link', { name: 'Start the first lab' }).click();
  await expect(page).toHaveURL(/\/play\/install$/);
  const menu = page.getByRole('navigation').getByRole('link', { name: 'Playground' });
  await expect(menu).toHaveAttribute('aria-current', 'page');
});
