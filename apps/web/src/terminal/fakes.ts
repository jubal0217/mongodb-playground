/* eslint-disable no-control-regex -- the fake screen reads what a terminal is sent. */
import { join } from 'node:path';
import { loadDocmap } from '@playground/docmap';
import type { Playground } from '@playground/sim-core';
import { createPlayground } from '@playground/sim-core';
import type { Guide } from './guide';
import type { SavedLab } from './saved';
import type { LabView, Page } from './session';
import { LabSession } from './session';
import type { Screen } from './view';
import { cells } from './view';

/** What the tests of the terminal and the panel share. */

export const ENTRIES = loadDocmap('9.0', join(import.meta.dirname, '../../../../content/docmap'));
export const DOCMAP = new Map(ENTRIES.map((e) => [e.id, e]));

/** Tuesday 8 December 2026, 09:00 UTC. */
export const START = 1796720400;

/** A terminal of the kind xterm.js is, with what the session sends: text, moves and erases. */
export class FakeScreen implements Screen {
  grid: string[][] = [[]];
  /** The first row still on the screen, not scrolled off. */
  top = 0;
  row = 0;
  col = 0;
  constructor(
    public width = 80,
    readonly height = 24,
  ) {}
  columns(): number {
    return this.width;
  }
  rows(): number {
    return this.height;
  }
  write(data: string): void {
    for (const [part, n, cmd] of data.matchAll(/\x1b\[\??([\d;]*)([A-Za-z])|[^]/gu)) {
      if (cmd) this.move(Number(n || 1), cmd);
      else if (part === '\r') this.col = 0;
      else if (part === '\n') this.down();
      else {
        if (this.col + cells(part!) > this.width) {
          this.col = 0;
          this.down();
        }
        this.line()[this.col] = part!;
        for (let k = 1; k < cells(part!); k++) this.line()[this.col + k] = '';
        this.col += cells(part!);
      }
    }
  }
  private line = () => (this.grid[this.row] ??= []);
  private down(): void {
    this.row++;
    this.top = Math.max(this.top, this.row - this.height + 1);
    this.line();
  }
  private move(n: number, cmd: string): void {
    this.col = Math.min(this.col, this.width - 1);
    if (cmd === 'A') this.row = Math.max(this.row - n, this.top);
    else if (cmd === 'B') this.row += n;
    else if (cmd === 'C') this.col += n;
    else if (cmd === 'H') this.row = this.col = this.top = 0;
    else if (cmd === 'J' && n === 2) this.grid = [[]];
    else if (cmd === 'J' && n === 1) {
      this.grid.length = this.row + 1;
      this.line().length = this.col;
    }
  }
  text(): string[] {
    return this.grid.map((r) =>
      Array.from(r, (c) => c ?? ' ')
        .join('')
        .trimEnd(),
    );
  }
}

/** A page with fake terminals and a clock the test moves. */
export function lab(
  opts: {
    guide?: Guide;
    atOnce?: boolean;
    servers?: number;
    width?: number;
    pg?: Playground;
    saved?: SavedLab;
    /** Seconds since START. */
    now?: number;
  } = {},
) {
  const screens: FakeScreen[] = [];
  let shown!: FakeScreen;
  let view!: LabView;
  let bells = 0;
  let closed = 0;
  let timers: { at: number; fn: () => void }[] = [];
  let clock = (opts.now ?? 0) * 1000;
  const said: string[] = [];
  const page: Page = {
    open: () => (screens.push(new FakeScreen(opts.width)), screens.at(-1)!),
    show: (s) => void (shown = s as FakeScreen),
    close: () => void closed++,
    changed: (v) => void (view = v),
    announce: (t) => void said.push(t),
    bell: () => void bells++,
    later(ms, fn) {
      const timer = { at: clock + ms, fn };
      timers.push(timer);
      return () => void (timers = timers.filter((t) => t !== timer));
    },
    now: () => START + clock / 1000,
    atOnce: () => opts.atOnce ?? false,
  };
  const pg =
    opts.saved?.pg ??
    opts.pg ??
    createPlayground({
      servers: Array.from({ length: opts.servers ?? 1 }, (_, k) => ({
        name: `mongodb${k}`,
        ip: `10.0.0.1${k}`,
        hostname: `mongodb${k}.example.net`,
      })),
      at: 0,
      start: START,
    });
  const session = new LabSession(pg, page, opts.guide, opts.saved);
  return {
    session,
    said,
    type: (...lines: string[]) => lines.forEach((l) => session.input(l + '\r')),
    keys: (data: string) => session.input(data),
    pass(ms: number) {
      for (const end = clock + ms; ;) {
        const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        clock = next?.at ?? end;
        if (!next) return;
        timers = timers.filter((t) => t !== next);
        next.fn();
      }
    },
    now: () => clock / 1000,
    screen: () => shown.text(),
    last: () => shown.text().at(-1),
    view: () => view,
    bells: () => bells,
    closed: () => closed,
  };
}
