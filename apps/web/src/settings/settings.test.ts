import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Settings } from './settings';
import { early, KEY } from './settings';

/** A page of its own, with the browser's storage: what is in it, or null when it is blocked. */
function browser(stored: string | null, blocked = false) {
  const dataset: Record<string, string> = {};
  const kept = new Map(stored === null ? [] : [[KEY, stored]]);
  const storage = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
  };
  vi.stubGlobal('document', { documentElement: { dataset } });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      if (blocked) throw new Error('SecurityError');
      return storage;
    },
  });
  return { dataset, kept };
}

const store = () => import('./store');
/** What the script in the page's head does. */
const head = () => new Function(early())();

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

describe('the settings', () => {
  it('are on the page before it is drawn', () => {
    const page = browser(JSON.stringify({ theme: 'dark', lessMotion: true, tour: 'done' }));
    head();
    expect(page.dataset).toEqual({ theme: 'dark', motion: 'reduce', tour: 'done' });
  });

  it.each([
    ['nothing', null, false],
    ['text that is not ours', '{"theme"', false],
    ['another value', 'null', false],
    ['a theme there is not', '{"theme":"blue"}', false],
    ['storage that is blocked', null, true],
  ])('are the usual ones with %s in the browser', async (_, stored, blocked) => {
    const page = browser(stored, blocked);
    head();
    expect(page.dataset).toEqual({ tour: 'new' });
    const { settings } = await store();
    expect(settings().lessMotion).toBe(false);
    expect(settings().tour).toBe('new');
  });

  it('change on the page and in the browser', async () => {
    const page = browser(JSON.stringify({ iconNames: true }));
    const { change, settings } = await store();
    change({ theme: 'light' });
    expect(page.dataset).toEqual({ theme: 'light', icons: 'named', tour: 'new' });
    expect(JSON.parse(page.kept.get(KEY)!) as Settings).toMatchObject({
      theme: 'light',
      iconNames: true,
    });
    change({ theme: 'system', iconNames: false });
    expect(page.dataset).toEqual({ tour: 'new' });
    expect(settings().theme).toBe('system');
  });

  it('know the labs that the first version only named, and leave its list behind', async () => {
    const page = browser(JSON.stringify({ saved: ['install', 'replica-set'] }));
    head();
    expect(page.dataset).toEqual({ tour: 'new', saved: 'yes' });
    const { change, settings } = await store();
    expect(settings().labs).toEqual({ install: 'unknown', 'replica-set': 'unknown' });
    change({ labs: { install: { step: 2, percent: 12 } } });
    expect(JSON.parse(page.kept.get(KEY)!)).not.toHaveProperty('saved');
    vi.resetModules();
    expect((await store()).settings().labs).toEqual({ install: { step: 2, percent: 12 } });
    change({ labs: {} });
    expect(page.dataset).toEqual({ tour: 'new' });
  });

  it.each([null, 5, 'abc', [null], { install: null }, { install: 5 }, { install: { step: 2 } }])(
    'leave out what is not about a lab: %j',
    async (labs) => {
      browser(JSON.stringify({ theme: 'dark', labs, saved: 5 }));
      head();
      const { settings } = await store();
      expect(settings().labs).toEqual({});
      expect(settings().theme).toBe('dark');
    },
  );

  it('last as long as the page when storage is blocked', async () => {
    const page = browser(null, true);
    const { change, settings } = await store();
    change({ theme: 'dark' });
    change({ tour: 'skipped' });
    expect(settings()).toMatchObject({ theme: 'dark', tour: 'skipped' });
    expect(page.dataset).toEqual({ theme: 'dark', tour: 'skipped' });
  });
});
