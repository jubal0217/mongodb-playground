import { FitAddon } from '@xterm/addon-fit';
import type { ITheme } from '@xterm/xterm';
import { Terminal } from '@xterm/xterm';
import type { DocmapEntry } from '@playground/docmap/schema';
import { scenarios } from '@playground/scenarios';
import { settings } from '../settings/store';
import { Guide } from './guide';
import type { LabView } from './session';
import { LabSession } from './session';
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
}

export interface Lab {
  /** Puts the lab on a page, as it was when it left the last one. */
  attach(page: LabPage): void;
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

const SCROLLBACK = 5000;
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

interface Running extends Lab {
  dispose(): void;
}

/** The labs opened since the site was loaded, by scenario. They live as long as the site is open. */
const running = new Map<string, Running>();

/** Opens a lab on a page: the one that is running already, or a new one. */
export function openLab(id: string, docmap: DocmapEntry[], page: LabPage): Lab {
  let lab = running.get(id);
  if (lab) lab.attach(page);
  else running.set(id, (lab = start(id, docmap, page)));
  return lab;
}

/** Ends a lab, so that opening it again starts it from the beginning. */
export function endLab(id: string): void {
  running.get(id)?.dispose();
  running.delete(id);
}

function start(id: string, docmap: DocmapEntry[], first: LabPage): Running {
  const scenario = scenarios.find((s) => s.id === id);
  if (!scenario) throw new Error(`no scenario "${id}"`);

  let page: LabPage | null = first;
  const now = () => Date.now() / 1000;
  const windows = new Set<Window>();
  let current: Window | null = null;
  const playground = scenario.start(new Map(docmap.map((e) => [e.id, e])), {
    start: Math.floor(now()),
    seed: Math.floor(Math.random() * 2 ** 32),
  });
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
    new Guide(scenario, docmap, playground),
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
    attach(next) {
      page = next;
      for (const w of windows) page.box.append(w.element);
      resized.observe(page.box);
      themed.observe(document.documentElement, { attributeFilter: ['data-theme', 'data-motion'] });
      for (const q of queries) q.addEventListener('change', restyle);
      restyle();
      session.resume();
    },
    detach() {
      page = null;
      session.pause();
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
  lab.attach(first);
  return lab;
}
