import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

/** What a first visit adds: the offer of a tour, the tour, the Guide, and the icons' tips. */

const offer = (page: Page) => page.getByRole('region', { name: 'Welcome' });
const tour = (page: Page) => page.locator('dialog.tour');
const guide = (page: Page) => page.getByRole('dialog', { name: 'Guide' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const terminal = (page: Page) => page.locator('.term-window:not([hidden]) textarea');
const tip = (page: Page) => page.locator('.icon-tip');
const commandIcon = (page: Page) => page.locator('.step-card .cmd .prov').first();

async function openLab(page: Page, scenario = 'install') {
  await page.goto(`/play/${scenario}`);
  await expect(page.locator('.term-window:not([hidden]) .xterm-rows')).toContainText('$');
}

async function run(page: Page, command: string) {
  await terminal(page).focus();
  await page.keyboard.type(`${command}\n`);
}

async function expectNoViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual([]);
}

test.describe('the tour', () => {
  test('starts from any page, and ends in the terminal', async ({ page }) => {
    await page.goto('/about');
    await offer(page).getByRole('button', { name: 'Take the tour' }).click();
    await expect(page).toHaveURL(/\/play\/install$/);
    const heading = (name: string) => tour(page).getByRole('heading', { name });
    await expect(heading('The servers')).toBeFocused();
    await expect(offer(page)).toBeHidden();
    await button(page, 'Next').click();
    await expect(heading('The lab panel')).toBeFocused();
    await button(page, 'Next').click();
    await expect(heading('Where a command comes from')).toBeFocused();
    await button(page, 'Back').click();
    await expect(heading('The lab panel')).toBeFocused();
    await button(page, 'Next').click();
    await button(page, 'Go to the terminal').click();
    await expect(tour(page)).toHaveCount(0);
    await expect(terminal(page)).toBeFocused();
    await page.reload();
    await expect(button(page, 'Guide')).toBeVisible();
    await expect(offer(page)).toBeHidden();
  });

  test('works with the keyboard alone, and Esc ends it', async ({ page }) => {
    await openLab(page);
    await button(page, 'Take the tour').focus();
    await page.keyboard.press('Enter');
    await expect(tour(page)).toBeVisible();
    // The page behind is out of reach.
    for (let n = 0; n < 6; n++) {
      await page.keyboard.press('Tab');
      const behind = page.locator(':is(a, header, main, footer):focus-within');
      await expect(behind.filter({ hasNot: page.locator('dialog.tour') })).toHaveCount(0);
    }
    await button(page, 'Next').focus();
    await page.keyboard.press('Enter');
    await expect(tour(page).getByRole('heading')).toHaveText('The lab panel');
    await page.keyboard.press('Escape');
    await expect(tour(page)).toHaveCount(0);
    await expect(terminal(page)).toBeFocused();
  });

  test('gives the focus back to the Guide, and leaves the panel as it was', async ({ page }) => {
    await openLab(page, 'replica-set');
    await button(page, 'Hide').click();
    await button(page, 'Guide').click();
    await guide(page).getByRole('button', { name: 'Take the tour' }).click();
    // It runs in the lab that is open, and shows the panel it is about.
    await expect(page).toHaveURL(/\/play\/replica-set$/);
    await expect(
      page.getByRole('region', { name: 'Lab panel', includeHidden: true }),
    ).toBeVisible();
    // A click on the page behind it, far from the card.
    await page.mouse.click(5, 795);
    await expect(tour(page)).toHaveCount(0);
    await expect(button(page, 'Guide')).toBeFocused();
    await expect(button(page, 'Show the steps')).toBeVisible();
  });

  test('ends when the browser goes back', async ({ page }) => {
    await page.goto('/about');
    await button(page, 'Take the tour').click();
    await expect(tour(page)).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'About', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: 'Playground', exact: true }).click();
    await page.getByRole('link', { name: /^Start ?: Install/ }).click();
    await expect(page.locator('.cards')).toBeVisible();
    await expect(tour(page)).toHaveCount(0);
  });

  for (const [width, height] of [
    [1280, 800],
    [1920, 1000],
    [1024, 640],
    [640, 400],
    [320, 512],
  ] as const) {
    test(`fits in a window of ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openLab(page, 'replica-set');
      await button(page, 'Take the tour').click();
      for (const next of ['Next', 'Next', 'Go to the terminal']) {
        const card = (await page.locator('.tour-card').boundingBox())!;
        expect(card.x).toBeGreaterThanOrEqual(0);
        expect(card.y).toBeGreaterThanOrEqual(0);
        expect(card.x + card.width).toBeLessThanOrEqual(width);
        expect(card.y + card.height).toBeLessThanOrEqual(height);
        if (width >= 1024) {
          // The part it is about stays in view beside it.
          const ring = (await page.locator('.tour-ring').evaluate(async (el) => {
            await Promise.all(el.getAnimations().map((a) => a.finished));
            return el.getBoundingClientRect().toJSON() as DOMRect;
          }))!;
          const apart =
            card.x + card.width <= ring.left ||
            card.x >= ring.right ||
            card.y + card.height <= ring.top ||
            card.y >= ring.bottom;
          expect(apart).toBe(true);
        }
        await button(page, next).click();
      }
    });
  }
});

test.describe('a window over the page', () => {
  test('opens with a double click, and stays', async ({ page }) => {
    await openLab(page);
    await button(page, 'Take the tour').dblclick();
    await page.waitForTimeout(300);
    await expect(tour(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await button(page, 'Guide').dblclick();
    await page.waitForTimeout(300);
    await expect(guide(page)).toBeVisible();
  });

  test('stays when a text selection ends outside it', async ({ page }) => {
    await openLab(page);
    const select = async (text: string) => {
      const from = (await page.getByText(text).first().boundingBox())!;
      await page.mouse.move(from.x + 60, from.y + 8);
      await page.mouse.down();
      await page.mouse.move(4, from.y + 12, { steps: 4 });
      await page.mouse.up();
      await page.waitForTimeout(100);
    };
    await button(page, 'Guide').click();
    await select('It is in the MongoDB docs');
    await expect(guide(page)).toBeVisible();
    await guide(page).getByRole('button', { name: 'Take the tour' }).click();
    await select('Each card is a simulated server');
    await expect(tour(page)).toBeVisible();
  });

  test('keeps the page behind it where it is', async ({ page }) => {
    await openLab(page);
    await button(page, 'Take the tour').click();
    await page.mouse.move(300, 600);
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => scrollY)).toBe(0);
  });
});

test.describe('with a slow connection', () => {
  // A request can still be on its way when a test ends.
  test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

  /** Holds back what `match` picks, until the returned function is called. */
  async function hold(page: Page, url: RegExp, match: (body: string) => boolean) {
    let go = () => {};
    const until = new Promise<void>((done) => (go = done));
    await page.route(url, async (route) => {
      const response = await route.fetch();
      if (match(await response.text())) await until;
      await route.fulfill({ response });
    });
    return go;
  }
  const lab = /\/play\/install[^?]*\.txt/;

  test('the offer stays until the tour opens', async ({ page }) => {
    const go = await hold(page, lab, () => true);
    await page.goto('/about');
    await button(page, 'Take the tour').click();
    await expect(offer(page)).toContainText('Opening the lab');
    go();
    await expect(tour(page)).toBeVisible();
    await expect(offer(page)).toBeHidden();
  });

  test('the tour does not come after the learner went elsewhere', async ({ page }) => {
    const go = await hold(page, lab, () => true);
    await page.goto('/about');
    await button(page, 'Take the tour').click();
    const nav = page.getByRole('navigation');
    await nav.getByRole('link', { name: 'Playground' }).click();
    await expect(page.getByRole('heading', { name: 'Your labs' })).toBeVisible();
    go();
    await page.getByRole('link', { name: /^Start ?: Install/ }).click();
    await expect(page.locator('.cards')).toBeVisible();
    await expect(tour(page)).toHaveCount(0);
    await expect(button(page, 'Take the tour')).toBeVisible();
  });

  test('the terminal takes the keys once it is there', async ({ page }) => {
    const go = await hold(page, /\.js$/, (body) => body.includes('xterm-helper-textarea'));
    await page.goto('/play/install');
    await button(page, 'Take the tour').click();
    for (const next of ['Next', 'Next', 'Go to the terminal']) await button(page, next).click();
    await expect(page.locator('#terminal')).toBeFocused();
    go();
    await expect(terminal(page)).toBeFocused();
  });
});

test('can be refused, and a lesson then offers the tour again', async ({ page }) => {
  await page.goto('/modules/replica-set/overview');
  const again = button(page, 'Take the 1-minute tour');
  await expect(again).toBeHidden();
  await button(page, 'Not now').click();
  await expect(offer(page)).toBeHidden();
  await expect(page.getByRole('main')).toBeFocused();
  await page.reload();
  await expect(offer(page)).toBeHidden();
  await again.click();
  await expect(tour(page)).toBeVisible();
  await page.goto('/modules/replica-set/overview');
  await expect(again).toBeHidden();
});

test.describe('the Guide', () => {
  test('keeps the settings, and other tabs follow', async ({ page, context }) => {
    const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const other = await context.newPage();
    await other.goto('/privacy');
    await page.goto('/');
    const light = await background();
    await button(page, 'Guide').click();
    await guide(page).getByLabel('Dark').check();
    expect(await background()).not.toBe(light);
    await expect(other.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.keyboard.press('Escape');
    await expect(button(page, 'Guide')).toBeFocused();
    await page.reload();
    expect(await background()).not.toBe(light);
    // Also on a computer that asks for the other one.
    await button(page, 'Guide').click();
    await expect(guide(page).getByLabel('Dark')).toBeChecked();
    await guide(page).getByLabel('Light').check();
    await page.emulateMedia({ colorScheme: 'dark' });
    expect(await background()).toBe(light);
    // A click beside the window closes it.
    await page.mouse.click(5, 795);
    await expect(guide(page)).toBeHidden();
  });

  test('turns the terminal dark or light with the page', async ({ page }) => {
    await openLab(page);
    const colour = () =>
      page
        .locator('.xterm-scrollable-element')
        .evaluate((el) => getComputedStyle(el).backgroundColor);
    const before = await colour();
    await button(page, 'Guide').click();
    await guide(page).getByLabel('Dark').check();
    await expect.poll(colour).not.toBe(before);
  });

  test('shows output at once', async ({ page }) => {
    await openLab(page);
    await button(page, 'Guide').click();
    await guide(page).getByLabel('Show terminal output at once').check();
    await page.keyboard.press('Escape');
    await run(page, 'sleep 60; uname');
    // Without the setting it takes three seconds.
    await expect(page.locator('.xterm-rows')).toContainText('Linux', { timeout: 1000 });
  });

  test('stops what moves', async ({ page }) => {
    await openLab(page);
    const moves = () =>
      page.locator('.step-card').evaluate((el) => getComputedStyle(el).animationName);
    expect(await moves()).toBe('rise');
    await button(page, 'Guide').click();
    await guide(page).getByLabel('Reduce motion').check();
    expect(await moves()).toBe('none');
  });

  test('puts the names next to the icons', async ({ page }) => {
    await openLab(page);
    const name = page.locator('.step-card .cmd .prov .lbl').first();
    await expect(name).toBeHidden();
    await button(page, 'Guide').click();
    await guide(page).getByLabel('Show the names beside the icons').check();
    await page.keyboard.press('Escape');
    await expect(name).toBeVisible();
    // Nothing scrolls sideways, also at 400% zoom.
    const over = (el: Element) => el.scrollWidth - el.clientWidth;
    expect(await page.locator('.lab-tab:not([hidden])').evaluate(over)).toBe(0);
    for (const path of ['/play/replica-set', '/modules/replica-set/start']) {
      await page.goto(path);
      for (const width of [320, 600, 960, 1280]) {
        await page.setViewportSize({ width, height: 512 });
        expect(await page.locator('html').evaluate(over), `${path} at ${width}`).toBe(0);
      }
    }
  });

  test('works while the browser blocks storage', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('Blocked', 'SecurityError');
        },
      });
    });
    await openLab(page);
    await button(page, 'Not now').click();
    await expect(offer(page)).toBeHidden();
    await button(page, 'Guide').click();
    await guide(page).getByLabel('Dark').check();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(errors).toEqual([]);
  });
});

test.describe('the tip of an icon', () => {
  test('shows for the mouse, and stays while the mouse is on it', async ({ page }) => {
    await openLab(page);
    await commandIcon(page).hover();
    await expect(tip(page)).toContainText('Not in docs');
    await expect(tip(page)).toContainText('written for this lab');
    await tip(page).hover();
    await page.waitForTimeout(400);
    await expect(tip(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tip(page)).toHaveCount(0);
    await commandIcon(page).hover();
    await expect(tip(page)).toBeVisible();
    await page.mouse.move(5, 5);
    await expect(tip(page)).toHaveCount(0);
  });

  test('leaves the command above in reach', async ({ page }) => {
    await openLab(page);
    await page.getByRole('button', { name: /SELinux policy/ }).click();
    await page.getByRole('button', { name: /Build the policy/ }).click();
    const icons = page.locator('.step-card .cmd .prov');
    await icons.nth(1).hover();
    const [first, box] = [(await icons.nth(0).boundingBox())!, (await tip(page).boundingBox())!];
    expect(box.x + box.width).toBeLessThanOrEqual(first.x);
  });

  test('stays for the keyboard while the mouse is elsewhere on the page', async ({ page }) => {
    await openLab(page);
    await page.locator('.step-card .step-head .prov').focus();
    await page.keyboard.press('Tab');
    await expect(tip(page)).toContainText('Not in docs');
    await page.mouse.move(300, 400);
    await page.mouse.move(310, 700);
    await page.waitForTimeout(400);
    await expect(tip(page)).toBeVisible();
  });

  test('shows for the keyboard', async ({ page }) => {
    await openLab(page);
    await page.locator('.step-card .step-head .prov').focus();
    await page.keyboard.press('Shift+Tab');
    await expect(tip(page)).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(tip(page)).toContainText('MongoDB docs');
    await page.keyboard.press('Tab');
    await expect(commandIcon(page)).toBeFocused();
    await expect(tip(page)).toContainText('Not in docs');
  });

  test('stays beside an icon that the browser scrolls to', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 500 });
    await openLab(page);
    await page.locator('.lab-tab:not([hidden])').evaluate((el) => el.scrollTo(0, 9999));
    await page.locator('.step-card .cmd-copy').focus();
    await page.keyboard.press('Shift+Tab');
    await expect(commandIcon(page)).toBeFocused();
    await expect(commandIcon(page)).toBeInViewport();
    await page.waitForTimeout(100);
    const icon = (await commandIcon(page).boundingBox())!;
    const box = (await tip(page).boundingBox())!;
    // At the left of a command's icon, on the same line.
    expect(icon.x - box.x - box.width).toBeCloseTo(6, 0);
    expect(box.y).toBeCloseTo(icon.y, 0);
  });

  test.describe('on a touch screen', () => {
    test.use({ hasTouch: true });
    test('shows after a tap', async ({ page }) => {
      await openLab(page);
      await commandIcon(page).tap();
      await expect(tip(page)).toContainText('Not in docs');
      await page.locator('.step-say').tap();
      await expect(tip(page)).toHaveCount(0);
    });
  });
});

test('says once what the Notes tab is for', async ({ page }) => {
  await openLab(page);
  const says = page.locator('.notes-tip');
  await run(page, 'ls');
  await expect(says).toHaveCount(0);
  await run(page, 'echo x >> /etc/hosts');
  await expect(says).toBeVisible();
  await says.getByRole('button', { name: 'OK' }).click();
  await expect(says).toHaveCount(0);
  // After a click, the next thing is to type.
  await expect(terminal(page)).toBeFocused();
  await run(page, 'echo y >> /etc/hosts');
  await expect(page.getByRole('tab', { name: 'Notes 2 new' })).toBeVisible();
  await expect(says).toHaveCount(0);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`in a ${colorScheme} window`, () => {
    test.use({ colorScheme, contextOptions: { reducedMotion: 'reduce' } });

    test('has no accessibility problems', async ({ page }) => {
      await openLab(page);
      await run(page, 'echo x >> /etc/hosts');
      await expect(page.locator('.notes-tip')).toBeVisible();
      await commandIcon(page).hover();
      await expect(tip(page)).toBeVisible();
      await expectNoViolations(page);
      await button(page, 'Guide').click();
      await expect(page.getByText('This computer already asks for it.')).toBeVisible();
      await expectNoViolations(page);
      await guide(page).getByRole('button', { name: 'Take the tour' }).click();
      for (const next of ['Next', 'Next', 'Go to the terminal']) {
        await expectNoViolations(page);
        await button(page, next).click();
      }
    });
  });
}

test('shows the whole transcript', async ({ page }) => {
  await openLab(page);
  await run(page, 'cat /etc/os-release');
  await expect(page.locator('.xterm-rows')).toContainText('REDHAT_SUPPORT_PRODUCT_VERSION');
  await button(page, 'Transcript').click();
  const text = page.locator('.transcript pre');
  // As tall as its text while that fits in the window. With `flex: 1` Safari cuts it off.
  expect(await text.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
  expect(await text.evaluate((el) => getComputedStyle(el).flexBasis)).toBe('auto');
});

test('has an icon for the browser tab', async ({ page, request }) => {
  await page.goto('/');
  for (const rel of ['icon', 'apple-touch-icon']) {
    const href = await page.locator(`link[rel="${rel}"]`).getAttribute('href');
    const response = await request.get(href!);
    expect(response.ok()).toBe(true);
    expect(response.headers()['content-type']).toMatch(/^image\//);
  }
  // Browsers also ask for it here by themselves.
  expect((await request.get('/favicon.ico')).ok()).toBe(true);
});
