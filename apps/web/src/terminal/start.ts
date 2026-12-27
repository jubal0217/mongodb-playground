import { FitAddon } from '@xterm/addon-fit';
import type { ITheme } from '@xterm/xterm';
import { Terminal } from '@xterm/xterm';
import type { DocmapEntry } from '@playground/docmap/schema';
import { scenarios } from '@playground/scenarios';
import type { Progress } from '../settings/settings';
import { settings } from '../settings/store';
import { Guide } from './guide';
import { endLab, list, running } from './running';
import type { SavedLab } from './saved';
import { readable } from './saved';
import type { LabView } from './session';
import { LabSession, SCROLLBACK } from './session';
import { owns, store, TIMEOUT_MS } from './storage';
import type { Screen } from './view';

/**
 * The part of the lab that loads after the page has painted: xterm.js, the simulator and the
 * scenarios, wired to a box on the page.
 */

/** The page a lab is on. */
export interface LabPage {
  /** The box the terminals go in. */
  box: HTMLElement;
  /** What a screen reader calls the terminal on this server, or on the laptop (null). */
  label(at: number | null): string;
  changed(view: LabView): void;
  announce(text: string): void;
  bell(): void;
  saving(state: Saving): void;
  /** Another tab opened or reset the lab while it was on no page here. It has to be opened again. */
  outdated(): void;
}

/**
 * What became of saving the lab in the browser. `late`: the storage didn't answer, and a saved copy
 * may be there. `slow`: it doesn't answer now. `changed`: this version of the site can't read the
 * saved copy, and started a new lab. `elsewhere`: another tab opened or reset the lab, and it ended
 * in this one.
 */
export type Saving = 'saved' | 'full' | 'blocked' | 'late' | 'slow' | 'changed' | 'elsewhere';

/** How the saved copy was found when the page asked for it. */
export type Found = SavedLab | null | 'blocked' | 'late';

export interface Lab {
  /** Puts the lab on a page, as it was when it left the last one. */
  attach(page: LabPage, again?: boolean): void;
  /** Takes it off again. The lab stands still until the next page, then catches up. */
  detach(): void;
  switchTo(server: number): void;
  openStep(place: { step: string; server?: number }): void;
  /** Shows the hint in its card, and returns it. */
  askHint(): string;
  showSummary(open: boolean): void;
  sawNotes(): void;
  transcript(): string;
  focus(): void;
}

/** xterm.js multiplies the font's own height, 1.26em for our mono font. This makes 1.3em. */
const LINE_HEIGHT = 1.03;
const SCROLLBAR_PX = 10;

class Window implements Screen {
  readonly element = document.createElement('div');
  readonly term: Terminal;
  private readonly fitting = new FitAddon();

  constructor(box: HTMLElement | undefined, onData: (data: string) => void, onResize: () => void) {
    this.term = new Terminal({
      ...look(),
      lineHeight: LINE_HEIGHT,
      scrollback: SCROLLBACK,
      cursorBlink: !still(),
      cursorInactiveStyle: 'outline',
      overviewRuler: { width: SCROLLBAR_PX },
    });
    this.element.className = 'term-window';
    box?.append(this.element);
    this.term.loadAddon(this.fitting);
    this.term.open(this.element);
    this.fitting.fit();
    this.term.attachCustomKeyEventHandler(keyFilter(this.term));
    this.term.onData(onData);
    this.term.onResize(onResize);
    // Bracketed paste: xterm.js marks pasted text, so a paste isn't run line by line.
    this.term.write('\x1b[?2004h');
  }

  write(data: string): void {
    this.term.write(data);
  }
  columns(): number {
    return this.term.cols;
  }
  rows(): number {
    return this.term.rows;
  }
  fit(): void {
    if (!this.element.hidden) this.fitting.fit();
  }
}

/** The keys the browser gets instead of the terminal. */
function keyFilter(term: Terminal): (e: KeyboardEvent) => boolean {
  let leaving = false;
  return (e) => {
    if (e.type !== 'keydown') return true;
    // Esc, then Tab or Shift+Tab, moves the focus on, as the page says under the terminal.
    if (e.key === 'Tab' && leaving) {
      leaving = false;
      return false;
    }
    if (e.key !== 'Shift') leaving = e.key === 'Escape';
    const ctrl = e.ctrlKey && !e.altKey && !e.metaKey;
    const key = e.key.toLowerCase();
    if (ctrl && key === 'v') return false;
    // On a Mac, Cmd+C copies and Ctrl+C is the terminal's.
    if (ctrl && key === 'c' && term.hasSelection() && !/Mac/.test(navigator.platform)) {
      // The browser copies after this handler returns, so the selection goes a moment later.
      setTimeout(() => term.clearSelection());
      return false;
    }
    return true;
  };
}

const still = () => settings().lessMotion || matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Font and colours from the design tokens (docs/design.md, "Terminal"). */
function look(): { theme: ITheme; fontFamily: string; fontSize: number } {
  const css = getComputedStyle(document.documentElement);
  const token = (name: string) => css.getPropertyValue(`--${name}`).trim();
  const [fg, dim, ok, err, warn] = ['fg', 'dim', 'ok', 'err', 'warn'].map((n) =>
    token(`term-${n}`),
  );
  return {
    fontFamily: token('f-mono'),
    fontSize: parseFloat(token('text-terminal')) * parseFloat(css.fontSize),
    theme: {
      background: token('term-bg'),
      foreground: fg,
      cursor: fg,
      cursorAccent: token('term-bg'),
      selectionBackground: token('term-selection'),
      selectionInactiveBackground: token('term-selection'),
      scrollbarSliderBackground: token('term-selection'),
      scrollbarSliderHoverBackground: dim,
      scrollbarSliderActiveBackground: dim,
      overviewRulerBorder: token('term-bg'),
      black: token('term-black'),
      red: err,
      green: ok,
      yellow: warn,
      blue: token('term-blue'),
      magenta: token('term-magenta'),
      cyan: token('term-cyan'),
      white: fg,
      brightBlack: dim,
      brightRed: err,
      brightGreen: ok,
      brightYellow: warn,
      brightBlue: token('term-bright-blue'),
      brightMagenta: token('term-bright-magenta'),
      brightCyan: token('term-bright-cyan'),
      brightWhite: token('term-cmd'),
    },
  };
}

/** xterm.js measures the font once, when a terminal opens. */
export async function loadFont(): Promise<void> {
  const { fontFamily, fontSize } = look();
  await document.fonts.load(`${fontSize}px ${fontFamily}`);
}

export interface Running extends Lab {
  /** Its saved copy could be read, or there was none. */
  readonly saves: boolean;
  progress(): Progress;
  dispose(): void;
}

/** Puts a lab that is running already on a page. */
export function attachLab(id: string, page: LabPage): Lab | null {
  const lab = running.get(id);
  lab?.attach(page, true);
  return lab ?? null;
}

/** Starts a lab on a page: as it was saved, or from the beginning. */
export function openLab(id: string, docmap: DocmapEntry[], page: LabPage, found: Found): Lab {
  // Without an answer from the storage, nothing is saved over what may be there.
  const unsaved = typeof found === 'string' ? found : null;
  const saved = typeof found === 'string' ? null : found;
  const from = (lab: SavedLab | null) => start(id, docmap, page, lab, unsaved);
  let lab: Running | null = null;
  try {
    lab = from(saved);
  } catch (e) {
    if (!saved) throw e;
    console.error(e);
    for (const w of page.box.querySelectorAll('.term-window')) w.remove();
    lab = from(null);
    list(id, lab.progress());
    page.saving('changed');
  }
  running.set(id, lab);
  // A lab that has a copy is listed when it is saved, which happens as soon as it is on the page.
  if (!unsaved && !saved) list(id, null);
  return lab;
}

function start(
  id: string,
  docmap: DocmapEntry[],
  first: LabPage,
  saved: SavedLab | null,
  unsaved: 'blocked' | 'late' | null,
): Running {
  const scenario = scenarios.find((s) => s.id === id);
  if (!scenario) throw new Error(`no scenario "${id}"`);
  if (saved && !readable(saved, scenario)) throw new Error('saved by another version of the site');

  let page: LabPage | null = first;
  const now = () => Date.now() / 1000;
  const windows = new Set<Window>();
  let current: Window | null = null;
  const playground =
    saved?.pg ??
    scenario.start(new Map(docmap.map((e) => [e.id, e])), {
      start: Math.floor(now()),
      seed: Math.floor(Math.random() * 2 ** 32),
    });
  let saving: Saving | null = unsaved ?? (saved && 'saved');
  const tell = (state: Saving) => {
    if (state !== saving) page?.saving(state);
    saving = state;
  };
  let timer = 0;
  /** Saves once, however many changes a key makes. */
  const saveSoon = () => {
    if (!unsaved) timer ||= window.setTimeout(save);
  };
  const save = () => {
    clearTimeout(timer);
    timer = 0;
    const copy = unsaved ? null : session.save();
    if (!copy) return;
    const reached = progress();
    const slow = setTimeout(tell, TIMEOUT_MS, 'slow');
    store(id, copy)
      .finally(() => clearTimeout(slow))
      .then(
        (mine) => {
          if (!mine) return endHere();
          tell('saved');
          // The last save of a lab that was reset can end after the reset.
          if (running.get(id) === lab) list(id, reached);
        },
        (e: unknown) => {
          console.error(e);
          const full = e instanceof DOMException && e.name === 'QuotaExceededError';
          tell(full ? 'full' : 'blocked');
        },
      );
  };
  /** Another tab opened or reset this lab. */
  const endHere = (tell: (page: LabPage) => void = (p) => p.saving('elsewhere')) => {
    if (running.get(id) !== lab) return;
    const last = page;
    endLab(id);
    if (last) tell(last);
  };
  const check = (tell?: (page: LabPage) => void) => {
    if (unsaved || document.visibilityState === 'hidden') return;
    owns(id).then((mine) => mine || endHere(tell), console.error);
  };
  const seen = () => check();

  const guide = new Guide(scenario, docmap, playground, saved?.guide);
  const progress = (): Progress => {
    const { step, server, percent } = guide.progress();
    return { step, server, percent };
  };
  const session: LabSession = new LabSession(
    playground,
    {
      open() {
        const w = new Window(
          page?.box,
          (data) => session.input(data),
          () => w === current && session.resized(),
        );
        windows.add(w);
        return w;
      },
      show(screen) {
        for (const w of windows) w.element.hidden = w !== screen;
        current = screen as Window;
        current.fit();
      },
      close(screen) {
        const w = screen as Window;
        windows.delete(w);
        w.term.dispose();
        w.element.remove();
      },
      changed(view) {
        if (page) current?.term.textarea?.setAttribute('aria-label', page.label(view.at));
        page?.changed(view);
        saveSoon();
      },
      announce: (text) => page?.announce(text),
      bell: () => page?.bell(),
      later(ms, fn) {
        const timer = setTimeout(fn, ms);
        return () => clearTimeout(timer);
      },
      now,
      atOnce: () => still() || settings().atOnce,
    },
    guide,
    saved,
  );

  const restyle = () => {
    for (const w of windows) Object.assign(w.term.options, look(), { cursorBlink: !still() });
  };
  const resized = new ResizeObserver(() => current?.fit());
  const themed = new MutationObserver(restyle);
  const queries = ['(prefers-color-scheme: dark)', '(prefers-reduced-motion: reduce)'].map((q) =>
    matchMedia(q),
  );
  const lab: Running = {
    saves: !unsaved,
    progress,
    attach(next, again) {
      page = next;
      for (const w of windows) page.box.append(w.element);
      resized.observe(page.box);
      themed.observe(document.documentElement, { attributeFilter: ['data-theme', 'data-motion'] });
      for (const q of queries) q.addEventListener('change', restyle);
      for (const type of ['focus', 'pageshow']) addEventListener(type, seen);
      document.addEventListener('visibilitychange', seen);
      restyle();
      session.resume();
      if (saving) page.saving(saving);
      check(again ? (p) => p.outdated() : undefined);
    },
    detach() {
      page = null;
      session.pause();
      save();
      for (const type of ['focus', 'pageshow']) removeEventListener(type, seen);
      document.removeEventListener('visibilitychange', seen);
      resized.disconnect();
      themed.disconnect();
      for (const q of queries) q.removeEventListener('change', restyle);
      for (const w of windows) w.element.remove();
    },
    switchTo: (server) => void session.switchTo(server),
    openStep: (place) => session.openStep(place),
    askHint: () => session.askHint(),
    showSummary: (open) => session.showSummary(open),
    sawNotes: () => session.sawNotes(),
    transcript: () => session.transcript(),
    focus: () => current?.term.focus(),
    dispose() {
      lab.detach();
      session.dispose();
      for (const w of windows) w.term.dispose();
      windows.clear();
    },
  };
  try {
    lab.attach(first);
  } catch (e) {
    // Nothing of it stays to get in the way of a new lab.
    unsaved = 'blocked';
    lab.dispose();
    throw e;
  }
  return lab;
}
