/* eslint-disable no-control-regex -- the fake screen reads what a terminal is sent. */
import { describe, expect, it } from 'vitest';
import { createPlayground } from '@playground/sim-core';
import type { ExecResult } from '@playground/sim-core';
import { LineEditor } from './editor';
import type { KeyName } from './keys';
import { decode } from './keys';
import { LONGEST_MS, pace } from './pacer';
import type { LabView, Page } from './session';
import { LabSession } from './session';
import type { Screen } from './view';
import { cells, columnsOf, LineView } from './view';

/** A terminal of the kind xterm.js is, with what the session sends: text, moves and erases. */
class FakeScreen implements Screen {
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

const press = (e: LineEditor, ...keys: (KeyName | { type: string })[]) =>
  keys.map((k) => (typeof k === 'string' ? e.press(k) : (e.insert(k.type), true)));

describe('keys', () => {
  it('tells keys, text and pastes apart', () => {
    expect(decode('ls\x1b[A\x7f\r')).toEqual([
      { kind: 'text', text: 'ls' },
      { kind: 'key', name: 'up' },
      { kind: 'key', name: 'backspace' },
      { kind: 'key', name: 'enter' },
    ]);
    expect(decode('\x1bOC\x1b[1;5D\x1b')).toEqual(
      ['right', 'wordLeft', 'escape'].map((name) => ({ kind: 'key', name })),
    );
    expect(decode('\x1b[15~\x1b[Z\x12é')).toEqual([
      { kind: 'key', name: 'unknown' },
      { kind: 'key', name: 'unknown' },
      { kind: 'key', name: 'unknown' },
      { kind: 'text', text: 'é' },
    ]);
  });

  it('takes the last newline and control characters off a paste', () => {
    expect(decode('\x1b[200~a\r\n\tb\x07\r\x1b[201~x')).toEqual([
      { kind: 'paste', text: 'a\n\tb' },
      { kind: 'text', text: 'x' },
    ]);
  });
});

describe('the line editor', () => {
  const editor = (...history: string[]) => new LineEditor(() => history);

  it('moves and deletes by character and by word', () => {
    const e = editor();
    press(e, { type: 'cat /etc/hosts' }, 'wordLeft', 'wordLeft', 'delete', { type: 'E' });
    expect([e.text, e.cursor]).toEqual(['cat /Etc/hosts', 6]);
    press(e, 'home', 'right', 'backspace', 'end', 'left', 'backspace');
    expect(e.text).toBe('at /Etc/hoss');
    press(e, 'home', 'wordRight', { type: '!' });
    expect(e.text).toBe('at! /Etc/hoss');
    expect(press(e, 'home', 'left', 'backspace', 'end', 'right', 'delete')).toEqual([
      true,
      false,
      false,
      true,
      false,
      false,
    ]);
  });

  it('moves over an emoji in one step', () => {
    const e = editor();
    press(e, { type: 'a😀' }, 'left');
    expect(e.cursor).toBe(1);
    press(e, 'right', 'backspace');
    expect(e.text).toBe('a');
  });

  it('puts back what Ctrl+W took, one after another', () => {
    const e = editor();
    press(e, { type: 'echo abc def' }, 'killWord', 'killWord');
    expect(e.text).toBe('echo ');
    press(e, 'yank', { type: '|' });
    expect(e.text).toBe('echo abc def|');
    press(e, 'killToStart', 'yank', 'yank');
    expect(e.text).toBe('echo abc def|echo abc def|');
    press(e, 'home', 'killWordRight', 'killToEnd', 'yank', 'killWordLeft');
    expect(e.text).toBe('echo abc def|echo abc ');
  });

  it('goes through the history, and keeps the line being typed', () => {
    const e = editor('one', 'two');
    press(e, { type: 'dra' }, 'up');
    expect(e.text).toBe('two');
    press(e, { type: '!' }, 'up');
    expect(e.text).toBe('one');
    expect(press(e, 'up')).toEqual([false]);
    press(e, 'down');
    expect(e.text).toBe('two!');
    press(e, 'down', { type: 'ft' });
    expect(e.text).toBe('draft');
    expect(press(e, 'down')).toEqual([false]);
    expect(e.take()).toBe('draft');
    press(e, 'up');
    expect(e.text).toBe('two');
  });
});

describe('the typed line on screen', () => {
  const draw = (width: number, lead: string, text: string, cursor: number) => {
    const screen = new FakeScreen(width);
    const view = new LineView(screen);
    view.open(lead);
    // Every step on the way is drawn over the one before.
    for (let n = 1; n <= text.length; n++) view.draw(text.slice(0, n), n);
    view.draw(text, cursor);
    return { screen, view, at: [screen.row, screen.col] };
  };

  it('wraps where the terminal does, with the cursor in place', () => {
    const { screen, view, at } = draw(10, '$ ', 'abcdefghijkl', 3);
    expect(screen.text()).toEqual(['$ abcdefgh', 'ijkl']);
    expect(at).toEqual([0, 5]);
    view.close();
    expect([screen.row, screen.col]).toEqual([1, 4]);
  });

  it('moves to the next row when the line fills one', () => {
    expect(draw(10, '$ ', 'abcdefgh', 8).at).toEqual([1, 0]);
    expect(draw(10, '$ ', 'abcdefgh', 0).at).toEqual([0, 2]);
  });

  it('draws the line again when the width changes', () => {
    const { screen, view } = draw(10, '$ ', 'abcdefghijkl', 12);
    // xterm.js leaves the line with the cursor to the program, wrapped as it was.
    screen.width = 20;
    view.resize(12);
    expect(screen.text()).toEqual(['$ abcdefghijkl']);
    screen.width = 8;
    view.resize(12);
    expect(screen.text()).toEqual(['$ abcdef', 'ghijkl']);
    expect([screen.row, screen.col]).toEqual([1, 6]);
  });

  it('leaves the rows that have scrolled off alone', () => {
    const screen = new FakeScreen(20, 4);
    const view = new LineView(screen);
    const pasted = ['a', 'b', 'c', 'd', 'e', 'f'].join('\n');
    view.open('$ ');
    view.draw(pasted, pasted.length);
    view.draw(`${pasted}x`, pasted.length + 1);
    view.draw(pasted, pasted.length);
    const shown = ['$ a', 'b', 'c', 'd', 'e', 'f'];
    expect(screen.text()).toEqual(shown);
    // Home is on a row out of reach. A change there shows the whole line again below.
    view.draw(pasted, 0);
    expect([screen.row, screen.col]).toEqual([2, 0]);
    view.draw(`x${pasted}`, 1);
    expect(screen.text()).toEqual([...shown, '$ xa', ...shown.slice(1)]);
    view.close();
    expect([screen.row, screen.col]).toEqual([11, 1]);
  });

  it('keeps an accent with its letter', () => {
    const { screen } = draw(20, '$ ', 'e\u0301e', 3);
    expect(screen.col).toBe(4);
  });

  it('counts wide characters, tabs and pasted lines', () => {
    expect(draw(10, '$ ', '中文中文中', 5).at).toEqual([1, 2]);
    expect(draw(40, '$ ', 'a\tb', 3).at).toEqual([0, 9]);
    const { screen, at } = draw(20, '$ ', 'echo a\necho b', 6);
    expect(screen.text()).toEqual(['$ echo a', 'echo b']);
    expect(at).toEqual([0, 8]);
  });

  it('lists names in columns as readline does', () => {
    const list = (names: string[], width: number) => columnsOf(names, width).split('\r\n');
    const names = ['ls', 'lsblk', 'lscpu', 'lsipc', 'lsirq'];
    expect(list(names, 80)[0]!.trimEnd()).toBe('ls     lsblk  lscpu  lsipc  lsirq');
    expect(list(names, 22).map((l) => l.trimEnd())).toEqual([
      'ls     lscpu  lsirq',
      'lsblk  lsipc',
      '',
    ]);
    // Three would fill all 21 columns, and readline keeps the last one free.
    expect(list(names, 21)[0]!.trimEnd()).toBe('ls     lsipc');
  });
});

describe('pacing', () => {
  const result = (began: number, clock: number, ...at: number[]) =>
    ({ output: at.map((a) => ({ at: a })), began, playground: { clock } }) as unknown as ExecResult;

  it('shows quick output at once', () => {
    expect(pace(result(5, 5, 5, 5))).toEqual([0, 0, 0]);
    expect(pace(result(5, 5.4, 5))).toEqual([0, 0]);
  });

  it('spreads a stage over the time it took, up to three seconds in all', () => {
    expect(pace(result(0, 2, 0, 0))).toEqual([0, 1000, 2000]);
    expect(pace(result(0, 30, 0, 0, 20, 20)).map(Math.round)).toEqual([0, 1000, 2000, 2500, 3000]);
    expect(pace(result(0, 75, 75))).toEqual([LONGEST_MS, LONGEST_MS]);
    expect(pace(result(0, 60))).toEqual([LONGEST_MS]);
  });
});

/** A page with fake terminals and a clock the test moves. */
function lab(opts: { still?: boolean; servers?: number; width?: number } = {}) {
  const screens: FakeScreen[] = [];
  let shown!: FakeScreen;
  let view!: LabView;
  let bells = 0;
  let closed = 0;
  let timers: { at: number; fn: () => void }[] = [];
  let clock = 0;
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
    now: () => 1796720400 + clock / 1000,
    still: () => opts.still ?? false,
  };
  const pg = createPlayground({
    servers: Array.from({ length: opts.servers ?? 1 }, (_, k) => ({
      name: `mongodb${k}`,
      ip: `10.0.0.1${k}`,
      hostname: `mongodb${k}.example.net`,
    })),
    at: 0,
    start: 1796720400,
  });
  const session = new LabSession(pg, page);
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
    screen: () => shown.text(),
    last: () => shown.text().at(-1),
    view: () => view,
    bells: () => bells,
    closed: () => closed,
  };
}

const P = '[cloud-user@mongodb0 ~]$';

describe('the lab at the terminal', () => {
  it('shows a prompt, what is typed and what it prints', () => {
    const l = lab();
    l.type('echo hi', 'cd /etc');
    expect(l.screen()).toEqual([
      `${P} echo hi`,
      'hi',
      `${P} cd /etc`,
      '[cloud-user@mongodb0 etc]$',
    ]);
    expect(l.said).toEqual(['hi', '[cloud-user@mongodb0 etc]$ ']);
  });

  it('takes answers on the line of the question, and hides a password', () => {
    const l = lab();
    l.type('touch f; rm -i f');
    expect(l.view().waiting).toBe(true);
    l.type('y', 'su -');
    l.type('secret');
    l.pass(1000);
    expect(l.screen().slice(1)).toEqual([
      "rm: remove regular empty file 'f'? y",
      `${P} su -`,
      'Password:',
      'su: Authentication failure',
      P,
    ]);
    expect(l.session.transcript()).not.toContain('secret');
    expect(l.view().waiting).toBe(false);
  });

  it('completes with Tab, and lists the names on the next one', () => {
    const l = lab();
    l.type('mkdir alpha alps');
    l.keys('ls al\t');
    expect(l.last()).toBe(`${P} ls alp`);
    l.keys('\t');
    expect(l.bells()).toBe(2);
    l.keys('\t');
    expect(l.screen().slice(1)).toEqual([`${P} ls alp`, 'alpha/  alps/', `${P} ls alp`]);
    l.keys('h\t');
    expect(l.last()).toBe(`${P} ls alpha/`);
    l.keys('\x15zzz\t');
    expect(l.bells()).toBe(4);
  });

  it('asks before it lists every command', () => {
    const l = lab();
    l.keys('\t\t');
    expect(l.last()).toMatch(/^Display all \d+ possibilities\? \(y or n\)$/);
    l.keys('?');
    expect(l.bells()).toBe(3);
    l.keys('n');
    expect(l.last()).toBe(P);
    // The last key was a Tab that changed nothing, so one more asks again.
    l.keys('\t\ty');
    expect(l.bells()).toBe(5);
    expect(l.screen().join(' ')).toContain('hostnamectl');
    expect(l.last()).toBe(P);
  });

  it('prints ^C after the line, and leaves with Ctrl+D on an empty one', () => {
    const l = lab();
    l.keys('echo no\x03');
    l.type('su -');
    l.keys('pass\x03');
    l.keys('ab\x01\x04\x05\x04');
    expect(l.last()).toBe(`${P} b`);
    expect(l.bells()).toBe(1);
    l.keys('\x7f\x04');
    expect(l.screen()).toEqual([
      `${P} echo no^C`,
      `${P} su -`,
      'Password:',
      P,
      'logout',
      'Connection to 10.0.0.10 closed.',
      'you@laptop:~$',
    ]);
    expect(l.view().at).toBeNull();
  });

  it('goes on in the same line after Ctrl+D at a question', () => {
    const l = lab();
    l.type('touch f; rm -i f');
    l.keys('\x04');
    expect(l.last()).toBe(`rm: remove regular empty file 'f'? ${P}`);
    l.type('echo hi');
    expect(l.screen().slice(-3)).toEqual([
      `rm: remove regular empty file 'f'? ${P} echo hi`,
      'hi',
      P,
    ]);
  });

  it('clears the screen, and keeps the line being typed with Ctrl+L', () => {
    const l = lab();
    l.type('echo hi');
    l.keys('ls\x0c');
    expect(l.screen()).toEqual([`${P} ls`]);
    expect(l.session.transcript()).toContain('hi');
    l.keys('\x15');
    l.type('clear');
    expect(l.screen()).toEqual([P]);
    expect(l.session.transcript()).toBe(P);
  });

  it('keeps a paste for Enter, except at a question', () => {
    const l = lab();
    l.keys('\x1b[200~touch a b; rm -i a\nrm -i b\necho done\n\x1b[201~');
    expect(l.screen()).toEqual([`${P} touch a b; rm -i a`, 'rm -i b', 'echo done']);
    l.keys('\r');
    l.keys('\x1b[200~y\ny\n\x1b[201~');
    expect(l.last()).toBe("rm: remove regular empty file 'b'? y");
    l.keys('\r');
    expect(l.screen().slice(-2)).toEqual(['done', P]);
  });

  it('recalls lines with the arrows, in mongosh and bash each their own', () => {
    const l = lab();
    l.type('echo a', 'echo b');
    l.keys('\x1b[A\x1b[A\x1b[B');
    expect(l.last()).toBe(`${P} echo b`);
    expect(l.said.slice(-3)).toEqual(['echo b', 'echo a', 'echo b']);
    l.keys('\x15');
    l.type('su -');
    l.keys('\x1b[A');
    expect(l.bells()).toBe(1);
  });

  it('paces a slow command, and any key shows the rest', () => {
    const l = lab();
    l.type('echo a; sleep 60; echo b; sleep 60');
    expect(l.screen().slice(1)).toEqual(['a', '']);
    l.pass(1600);
    expect(l.screen().slice(1)).toEqual(['a', 'b', '']);
    expect(l.said).toEqual([]);
    l.pass(1500);
    expect(l.last()).toBe(P);
    expect(l.said).toEqual(['a\nb']);

    l.type('sleep 60; echo c');
    // Enter only hurries it. Other keys are the start of the next line.
    l.keys('\r');
    expect(l.screen().slice(-2)).toEqual(['c', P]);
    l.type('sleep 60; echo d');
    l.keys('ls');
    expect(l.screen().slice(-2)).toEqual(['d', `${P} ls`]);
    l.pass(5000);
    expect(l.said).toHaveLength(3);
  });

  it('does not pace for someone who asked for less motion', () => {
    const l = lab({ still: true });
    l.type('sleep 60; echo c');
    expect(l.screen().slice(-2)).toEqual(['c', P]);
  });

  it('collects the notes, newest first, and says them', () => {
    const l = lab();
    l.type('echo x >> /etc/hosts', 'vim');
    expect(l.view().notes.map((n) => [n.id, n.kind, n.server])).toEqual([
      [1, 'info', 0],
      [0, 'mistake', 0],
    ]);
    expect(l.said[1]).toContain('Lab note: vim');
  });

  it('has the whole output in the transcript, also while it is still being shown', () => {
    const l = lab();
    l.type('sleep 60; echo late');
    expect(l.session.transcript()).toBe(`${P} sleep 60; echo late\nlate\n${P}`);
  });

  it('shows nothing more once the page is gone', () => {
    const l = lab();
    l.type('sleep 60; echo late');
    l.session.dispose();
    l.pass(5000);
    expect(l.last()).toBe('');
    expect(l.said).toEqual([]);
  });

  it('reads out the end of a long output', () => {
    const l = lab();
    l.type('ps aux');
    expect(l.said[0]).toMatch(/^\d+ lines\. The last 20:\n/);
    expect(l.said[0]!.split('\n')).toHaveLength(21);
  });

  it('keeps a terminal for each server', () => {
    const l = lab({ servers: 3 });
    l.type('echo zero');
    l.keys('half');
    l.session.switchTo(1);
    expect(l.screen()).toEqual(['[cloud-user@mongodb1 ~]$']);
    l.type('su -');
    expect(l.session.switchTo(0)).toBe(false);
    l.type('');
    expect(l.session.switchTo(0)).toBe(true);
    expect(l.screen()).toEqual([`${P} echo zero`, 'zero', `${P} half`]);
    expect(l.view().at).toBe(0);
  });

  it('answers no for a list of names nobody chose before changing servers', () => {
    const l = lab({ servers: 2 });
    l.keys('\t\t');
    l.session.switchTo(1);
    l.type('echo hi');
    expect(l.screen()[1]).toBe('hi');
    l.session.switchTo(0);
    expect(l.last()).toBe(P);
  });

  it('follows ssh from one server to another', () => {
    const l = lab({ servers: 2 });
    l.session.switchTo(1);
    l.session.switchTo(0);
    l.type('exit', 'ssh cloud-user@10.0.0.11', 'yes');
    expect(l.view().at).toBe(1);
    expect(l.closed()).toBe(1);
    l.session.switchTo(0);
    expect(l.screen()).toEqual([P]);
    l.session.switchTo(1);
    expect(l.screen()).toContain('you@laptop:~$ ssh cloud-user@10.0.0.11');
    l.type('exit');
    l.session.switchTo(0);
    expect(l.closed()).toBe(2);
  });

  it('draws a long line over several rows', () => {
    const l = lab({ width: 40 });
    l.type('echo ' + 'x'.repeat(60));
    expect(l.screen()).toEqual([
      `${P} echo ${'x'.repeat(10)}`,
      'x'.repeat(40),
      'x'.repeat(10),
      'x'.repeat(40),
      'x'.repeat(20),
      P,
    ]);
  });
});
