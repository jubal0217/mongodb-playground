import { chromium, type BrowserContext, type LaunchOptions, type Page } from 'playwright';
import { loadDocmap } from '@playground/docmap';
import {
  formatLine,
  groupByUrl,
  summarize,
  type CheckEntry,
  type CheckResult,
  type Outcome,
} from './lib';

const ANCHOR_TIMEOUT_MS = 15_000;

function launchOptions(): LaunchOptions {
  const options: LaunchOptions = {};
  const executablePath = process.env['PLAYWRIGHT_CHROMIUM_EXECUTABLE'];
  if (executablePath) options.executablePath = executablePath;
  const proxy = process.env['HTTPS_PROXY'];
  if (proxy) options.proxy = { server: proxy };
  return options;
}

const hasAnchor = (page: Page, anchor: string): Promise<boolean> =>
  page
    .waitForFunction((id) => document.getElementById(id) !== null, anchor, {
      timeout: ANCHOR_TIMEOUT_MS,
    })
    .then(() => true)
    .catch(() => false);

/** Some pages have the section in a tab that opens only with the anchor in the address. */
async function opens(context: BrowserContext, { url, anchor }: CheckEntry): Promise<boolean> {
  const page = await context.newPage();
  try {
    await page.goto(`${url}#${anchor}`, { waitUntil: 'load', timeout: 45_000 });
    return await hasAnchor(page, anchor);
  } catch {
    return false;
  } finally {
    await page.close();
  }
}

async function main(): Promise<number> {
  const entries: CheckEntry[] = loadDocmap('9.0').flatMap((e) =>
    e.url && e.anchor ? [{ id: e.id, url: e.url, anchor: e.anchor, file: e.file }] : [],
  );
  const groups = groupByUrl(entries);

  const browser = await chromium.launch(launchOptions());
  const results: CheckResult[] = [];
  try {
    const context = await browser.newContext();
    for (const group of groups) {
      const page = await context.newPage();
      let groupOutcome: Outcome | undefined;
      try {
        const response = await page.goto(group.url, { waitUntil: 'load', timeout: 45_000 });
        if (!response) groupOutcome = { status: 'error', message: 'no response' };
        else if (response.status() >= 400)
          groupOutcome = { status: 'http', code: response.status() };
        else await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
      } catch (err) {
        groupOutcome = {
          status: 'error',
          message: (err as Error).message.split('\n')[0] ?? 'error',
        };
      }

      for (const entry of group.entries) {
        let outcome: Outcome;
        if (groupOutcome) {
          outcome = groupOutcome;
        } else {
          const found = (await hasAnchor(page, entry.anchor)) || (await opens(context, entry));
          outcome = found ? { status: 'ok' } : { status: 'missing-anchor' };
        }
        const result = { entry, outcome };
        results.push(result);
        console.log(formatLine(result));
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }

  const { total, failed, exitCode } = summarize(results);
  console.log(
    failed === 0 ? `\nAll ${total} anchors found.` : `\n${failed} of ${total} entries failed.`,
  );
  return exitCode;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
