import type { ExecResult, Line, Playground } from '@playground/sim-core';
import {
  catchUp,
  complete,
  currentHost,
  echoOf,
  endOfInput,
  exec,
  focusServer,
  interrupt,
  prompt,
} from '@playground/sim-core';
import type { Card } from './cards';
import { changes } from './cards';
import { LineEditor } from './editor';
import type { Guide, GuideView } from './guide';
import type { Key, KeyName } from './keys';
import { decode } from './keys';
import { pace } from './pacer';
import { busyCards, cardsOf } from './status';
import type { SavedLab, SavedPane } from './saved';
import { FORMAT } from './saved';
import type { Screen } from './view';
import { ASK_ABOVE, columnsOf, dimText, LineView, typedText, uncoloured } from './view';

export interface LabNote {
  id: number;
  kind: 'mistake' | 'info';
  text: string;
  /** The server it is about, or null for the laptop. */
  server: number | null;
  /** The learner has had it in view. */
  seen: boolean;
}

/** What the page shows around the terminal. */
export interface LabView {
  /** The server the terminal is on, or null for the laptop. */
  at: number | null;
  /** A question or an unfinished command waits, so the terminal can't go to another server. */
  waiting: boolean;
  /** Newest first. */
  notes: readonly LabNote[];
  /** The mistake in the last command, by its note's id. */
  fresh: number | null;
  /** One for each server. */
  cards: readonly Card[];
  /** The steps, or null in a lab without any. */
  guide: GuideView | null;
}

export interface Page {
  /** A new terminal for a server the learner hasn't opened yet. */
  open(): Screen;
  /** Puts this terminal in view, in place of the one before. */
  show(screen: Screen): void;
  close(screen: Screen): void;
  changed(view: LabView): void;
  /** Text for a screen reader to say, once. */
  announce(text: string): void;
  bell(): void;
  /** Runs `fn` after `ms`, and returns a function that calls it off. */
  later(ms: number, fn: () => void): () => void;
  /** Real time, in seconds since 1970. */
  now(): number;
  /** The learner asked for output at once, or for less motion. */
  atOnce(): boolean;
}

/** One terminal window: its screen, and the line typed at the bottom of it. */
interface Pane {
  screen: Screen;
  editor: LineEditor;
  view: LineView;
  /** What the line starts with: output that has no newline yet (a question), then the prompt. */
  lead: string;
  /** Everything shown, with its colours. */
  lines: string[];
}

/** How often the lab catches up with the clock while nobody types. */
const TICK_MS = 1000;
/** Lines of output a screen reader hears. The Transcript has the rest. */
const SPOKEN = 20;
/** Lines a terminal keeps, on the screen and saved. */
export const SCROLLBACK = 5000;
const CUT = dimText('(Earlier lines were not saved.)');
/** Keys that only hurry the output along. A real answer or command can follow them. */
const HURRY: readonly KeyName[] = ['enter', 'interrupt', 'escape', 'unknown'];

/** The learner at the lab's terminal: keys in, output on the screen, one playground behind it. */
export class LabSession {
  private pane: Pane;
  private readonly panes = new Map<number, Pane>();
  /** The terminals of a saved lab that the learner hasn't come back to yet, by server. */
  private readonly unopened = new Map<number, SavedPane>();
  private notes: LabNote[] = [];
  private fresh: number | null = null;
  /** The learner has run something, so there is something to save. */
  private used = false;
  /** Output still being shown: call it to show the rest at once. */
  private finish: (() => void) | null = null;
  /** Calls off the next step of that output. */
  private cancel = () => {};
  /** The last key was a Tab that changed nothing, so another one lists the names. */
  private tabbed = false;
  /** "Display all 807 possibilities?" waits for a y or n. */
  private listing: string[] | null = null;
  private cards: readonly Card[];
  /** What the cards show instead while a command's output is still coming. */
  private busy: readonly Card[] | null = null;
  private shown!: LabView;
  /**
   * How far the lab's clock is ahead of real time, in seconds. A command that takes a minute in
   * the lab shows its output in a few seconds, and from there the lab's clock keeps its lead.
   */
  private ahead = 0;
  /** Calls off the next tick, while the lab is on the page. */
  private untick: (() => void) | null = null;

  constructor(
    private pg: Playground,
    private readonly page: Page,
    private readonly guide: Guide | null = null,
    /** The lab `pg` is from, if it was saved. */
    saved: SavedLab | null = null,
  ) {
    this.cards = cardsOf(pg);
    if (saved) {
      this.used = true;
      this.ahead = saved.ahead;
      this.notes = saved.notes;
      this.fresh = saved.fresh;
      for (const p of saved.panes)
        if (p.server !== null && p.server !== pg.at) this.unopened.set(p.server, p);
    }
    this.pane = this.newPane(saved?.panes.find((p) => p.server === pg.at));
    if (pg.at !== null) this.panes.set(pg.at, this.pane);
    page.show(this.pane.screen);
    this.changed();
  }

  /**
   * The lab as it is now. Null while a command's output is still coming, and in a lab where
   * nothing was run yet.
   */
  save(): SavedLab | null {
    if (this.finish || !this.used) return null;
    const { pg, ahead, notes, fresh, guide } = this;
    const panes = [...this.panes].map(([server, pane]) => savedPane(server, pane));
    if (pg.at === null) panes.push(savedPane(null, this.pane));
    return {
      format: FORMAT,
      pg,
      ahead,
      panes: [...panes, ...this.unopened.values()],
      notes,
      fresh,
      guide: guide?.save() ?? null,
    };
  }

  /** The lab is on the page: its clock runs, and the page gets what it shows. */
  resume(): void {
    this.untick?.();
    this.page.show(this.pane.screen);
    this.catchUp();
    this.changed();
    const wait = () => {
      this.untick = this.page.later(TICK_MS, () => {
        this.catchUp();
        wait();
      });
    };
    wait();
  }

  /** The learner went to another page. Output still being shown is all there when they return. */
  pause(): void {
    this.finish?.();
    this.untick?.();
    this.untick = null;
  }

  private now(): number {
    return this.page.now() + this.ahead;
  }

  /**
   * What happened in the lab since the last key: a member became primary, for example. While a
   * command's output shows, the lab's clock is already at its end, so nothing happens.
   */
  private catchUp(): void {
    const next = catchUp(this.pg, this.now());
    if (next === this.pg) return;
    this.pg = next;
    const said = [...this.updateCards(), ...(this.guide?.update(next, true) ?? [])];
    // A step can come undone, or its hint change, without a word.
    const same = JSON.stringify(this.guide?.view() ?? null) === JSON.stringify(this.shown.guide);
    if (same && !said.length) return;
    this.changed();
    if (said.length) this.page.announce(said.join(' '));
  }

  /** Brings the cards up to date, and returns what changed on them, in words. */
  private updateCards(): string[] {
    const before = this.cards;
    this.cards = cardsOf(this.pg);
    return changes(
      before,
      this.cards,
      this.pg.servers.map((sv) => sv.name),
    );
  }

  get playground(): Playground {
    return this.pg;
  }

  /** The terminal in view as plain text, up to the line being typed. */
  transcript(): string {
    this.finish?.();
    return uncoloured([...this.pane.lines, this.pane.lead].join('\n')).trimEnd();
  }

  /** Opens another server's terminal. False while something waits for an answer in this one. */
  switchTo(server: number): boolean {
    this.finish?.();
    if (this.pg.at === server) return true;
    const next = focusServer(this.pg, server);
    if (next === this.pg) return false;
    if (this.listing) this.answerListing({ kind: 'text', text: 'n' });
    const { pane } = this;
    // On the laptop the window belongs to no server, and nothing leads back to it.
    if (this.pg.at === null) this.page.close(pane.screen);
    this.pg = next;
    this.guide?.update(next);
    this.pane = this.panes.get(server) ?? this.newPane(this.unopened.get(server));
    this.unopened.delete(server);
    this.panes.set(server, this.pane);
    this.page.show(this.pane.screen);
    this.changed();
    return true;
  }

  /** Opens the card of a step, for one server or for the one the terminal suits. */
  openStep(place: { step: string; server?: number }): void {
    this.guide?.show(place);
    this.changed();
  }

  /** "Need a hint?" on the card. Returns the hint, for a screen reader. */
  askHint(): string {
    const lines = this.guide?.ask() ?? [];
    this.changed();
    return lines.join('\n');
  }

  showSummary(open: boolean): void {
    this.guide?.showSummary(open);
    this.changed();
  }

  /** The notes are in view. */
  sawNotes(): void {
    if (this.notes.every((n) => n.seen)) return;
    this.notes = this.notes.map((n) => ({ ...n, seen: true }));
    this.changed();
  }

  /** The terminal in view changed its width. */
  resized(): void {
    // Output still coming, and the question about a long list, stay as they are.
    if (!this.finish && !this.listing) this.pane.view.resize(this.pane.editor.cursor);
  }

  /** The lab is over: nothing more is shown. */
  dispose(): void {
    this.untick?.();
    this.cancel();
    this.finish = null;
  }

  /** What xterm.js received: keys, a paste, or text from an input method. */
  input(data: string): void {
    for (const key of decode(data)) this.press(key);
  }

  private press(key: Key): void {
    if (this.finish) {
      this.finish();
      const skips = key.kind === 'key' ? HURRY.includes(key.name) : key.text === ' ';
      if (skips) return;
    }
    if (this.listing) return this.answerListing(key);
    const tabbed = this.tabbed;
    this.tabbed = false;
    const { editor } = this.pane;
    if (key.kind === 'text') {
      editor.insert(key.text);
      return this.redraw();
    }
    if (key.kind === 'paste') return this.paste(key.text);
    switch (key.name) {
      case 'enter':
        return this.enter();
      case 'tab':
        return this.tab(tabbed);
      case 'interrupt':
        return this.signal((typed) => interrupt(this.pg, typed, this.now()));
      case 'endOfInput':
        if (!editor.text) return this.signal(() => endOfInput(this.pg, this.now()));
        return this.edit('delete');
      case 'clear':
        this.pane.screen.write('\x1b[H\x1b[2J');
        this.pane.view.open(this.pane.lead);
        return this.redraw();
      case 'escape':
      case 'unknown':
        return;
      default:
        return this.edit(key.name);
    }
  }

  private edit(name: KeyName): void {
    const recalls = name === 'up' || name === 'down';
    // A question has no history of its own.
    const done = !(recalls && this.pg.ask) && this.pane.editor.press(name);
    if (!done) return this.page.bell();
    this.redraw();
    if (recalls && !this.secret) this.page.announce(this.pane.editor.text || 'Empty line');
  }

  private get secret(): boolean {
    return echoOf(this.pg.ask) !== 'plain';
  }

  private redraw(): void {
    const { editor, view } = this.pane;
    const echo = echoOf(this.pg.ask);
    if (echo !== 'nothing') view.draw(this.echoed(editor.text), editor.cursor);
  }

  /** What the terminal shows for typed text: at a question for a password, stars or nothing. */
  private echoed(text: string): string {
    const echo = echoOf(this.pg.ask);
    return echo === 'plain' ? text : echo === 'stars' ? '*'.repeat(text.length) : '';
  }

  /**
   * A shell takes pasted lines as one block and waits for Enter. A question reads them as if
   * they were typed, one at a time.
   */
  private paste(text: string): void {
    if (!this.pg.ask) {
      this.pane.editor.insert(text);
      return this.redraw();
    }
    text.split('\n').forEach((line, k) => {
      if (k > 0) this.press({ kind: 'key', name: 'enter' });
      this.finish?.();
      if (line) this.press({ kind: 'text', text: line });
    });
  }

  private enter(): void {
    const { pane, secret, unfinished } = this;
    this.used = true;
    pane.view.close();
    const typed = secret ? pane.editor.takeSecret() : pane.editor.take();
    const echoed = this.echoed(typed);
    if (this.pg.ask?.kind === 'passwordPrompt') {
      // mongosh prints the result right after the stars. An error takes their place.
      const result = exec(this.pg, typed, this.now());
      const failed = result.output[0]?.kind === 'err';
      if (failed) pane.screen.write('\r\x1b[K');
      return this.show(result, pane.lead, failed ? '' : echoed);
    }
    pane.screen.write('\r\n');
    pane.lines.push(...(pane.lead + typedText(echoed)).split('\n'));
    if (this.guide && typed.trim() === 'hint' && !secret && !unfinished) return this.hint();
    if (!this.pg.ask) this.guide?.typed(typed, unfinished);
    this.show(exec(this.pg, typed, this.now()));
  }

  /** The prompt is for the next line of a command that isn't finished. */
  private get unfinished(): boolean {
    const { pending, at, servers } = this.pg;
    return !!pending || (at !== null && !!servers[at]!.mongosh?.pending);
  }

  /**
   * The lab's own word at a prompt, which no program sees: it prints the hint, and a question
   * still waits for its answer. In a password or an unfinished command it is a word like others.
   */
  private hint(): void {
    const { pane } = this;
    const lines = this.guide!.ask();
    // The first line is prose, so it wraps between words. The others are commands to copy.
    const [text, ...commands] = lines;
    const shown = [...wrapped(text!, pane.screen.columns()), ...commands].map(dimText);
    pane.screen.write(shown.map((line) => `${line}\r\n`).join(''));
    pane.lines.push(...shown);
    pane.view.open(pane.lead);
    this.changed();
    this.page.announce(lines.join('\n'));
  }

  /** Ctrl+C and Ctrl+D: what they print goes on right after the line. */
  private signal(send: (typed: boolean) => ExecResult): void {
    const { pane, secret } = this;
    this.used = true;
    pane.view.close();
    const typed = secret ? pane.editor.takeSecret() : pane.editor.take();
    const echoed = this.echoed(typed);
    this.show(send(typed !== ''), pane.lead, echoed);
  }

  private tab(again: boolean): void {
    const { editor } = this.pane;
    const found = complete(this.pg, editor.text, editor.cursor);
    if (!found) return this.page.bell();
    const before = editor.text;
    const typed = before.slice(found.from, editor.cursor);
    const rest = before.slice(editor.cursor);
    editor.set(before.slice(0, found.from) + found.text + rest, found.from + found.text.length);
    this.redraw();
    if (!found.options.length) return this.page.announce(editor.text);
    this.page.bell();
    this.tabbed = found.text === typed;
    if (!again || !this.tabbed) return;
    if (found.options.length < ASK_ABOVE) return this.list(found.options);
    this.pane.view.close();
    this.pane.screen.write(`\r\nDisplay all ${found.options.length} possibilities? (y or n)`);
    this.listing = found.options;
  }

  private answerListing(key: Key): void {
    const options = this.listing!;
    const yes = key.kind === 'text' && /^[yY ]/.test(key.text);
    const no =
      key.kind === 'key'
        ? key.name === 'backspace' || key.name === 'interrupt'
        : /^[nN]/.test(key.text);
    if (!yes && !no) return this.page.bell();
    this.listing = null;
    if (yes) return this.list(options);
    this.pane.screen.write('\r\n');
    this.pane.view.open(this.pane.lead);
    this.redraw();
  }

  private list(options: string[]): void {
    const { pane } = this;
    pane.view.close();
    pane.screen.write(`\r\n${columnsOf(options, pane.screen.columns())}`);
    pane.view.open(pane.lead);
    this.redraw();
    this.page.announce(
      options.length > SPOKEN
        ? `${options.length} names, starting with ${options.slice(0, SPOKEN).join(', ')}`
        : options.join(', '),
    );
  }

  /**
   * Prints what a line led to, in its own time, then the next prompt. The screen's last row holds
   * `lead` and `typed` already.
   */
  private show(result: ExecResult, lead = '', typed = ''): void {
    const { pane, pg: from } = this;
    this.pg = result.playground;
    let row = lead + typed;
    if (result.clear) {
      pane.screen.write('\x1b[H\x1b[2J\x1b[3J');
      pane.lines.length = 0;
      row = '';
    }
    const ends = result.partial ? result.output.length - 1 : result.output.length;
    const lines = result.output.slice(0, ends);
    const times = pace(result);
    const last = this.page.atOnce() ? 0 : times.at(-1)!;
    let shown = 0;
    const print = (count: number) => {
      const next = lines.slice(shown, count);
      if (next.length) pane.screen.write(next.map((l) => `${drawn(l)}\r\n`).join(''));
      shown += next.length;
    };
    this.finish = () => {
      this.cancel();
      this.finish = null;
      this.busy = null;
      this.ahead = Math.max(this.ahead, this.pg.start + this.pg.clock - this.page.now());
      print(ends);
      if (lines.length) {
        const before = row && lead + typedText(typed);
        pane.lines.push(...(before + lines.map(drawn).join('\n')).split('\n'));
        row = '';
      }
      const open = row + (result.output[ends]?.text ?? '');
      this.arrive(from.at);
      pane.lead = open + prompt(this.pg);
      pane.view.open(pane.lead, row);
      this.speak(result, from.at);
      this.changed();
    };
    if (last > 0) {
      this.busy = busyCards(from, this.pg);
      this.changed();
    }
    const run = (elapsed: number) => {
      if (elapsed >= last) return this.finish!();
      print(times.filter((t, k) => k < ends && t <= elapsed).length);
      const next = times.find((t) => t > elapsed)!;
      this.cancel = this.page.later(next - elapsed, () => run(next));
    };
    run(0);
  }

  /** The terminal may be on another machine now, after ssh or exit. */
  private arrive(from: number | null): void {
    const { at } = this.pg;
    if (at === from) return;
    if (from !== null && this.panes.get(from) === this.pane) this.panes.delete(from);
    if (at === null) return;
    // sshd's new login closes the terminal that was open there.
    this.unopened.delete(at);
    const old = this.panes.get(at);
    this.panes.set(at, this.pane);
    if (old && old !== this.pane) this.page.close(old.screen);
  }

  private speak(result: ExecResult, server: number | null): void {
    const { output, notes } = result;
    const lines = output.map((l) => l.text).filter((t) => t.trim());
    const text =
      lines.length > SPOKEN
        ? [`${lines.length} lines. The last ${SPOKEN}:`, ...lines.slice(-SPOKEN)]
        : lines;
    const added = notes.map((n, k) => ({ ...n, id: this.notes.length + k, server, seen: false }));
    this.fresh = added.find((n) => n.kind === 'mistake')?.id ?? null;
    this.notes = [...added.reverse(), ...this.notes];
    const said = [
      ...text,
      ...notes.map((n) => `Lab note: ${n.text}`),
      ...this.updateCards(),
      ...(this.guide?.update(this.pg) ?? []),
    ];
    this.page.announce(said.join('\n') || prompt(this.pg));
  }

  private newPane(saved?: SavedPane): Pane {
    const screen = this.page.open();
    const editor = new LineEditor(() => {
      const host = currentHost(this.pg);
      return this.pg.ask ? [] : (host.mongosh ?? host.shell).history;
    });
    const view = new LineView(screen);
    const { lead, lines } = saved ?? { lead: prompt(this.pg), lines: [] };
    if (lines.length) screen.write(lines.map((l) => `${l}\r\n`).join(''));
    view.open(lead);
    return { screen, editor, view, lead, lines: [...lines] };
  }

  private changed(): void {
    const { at, ask, pending } = this.pg;
    const news = { notes: this.notes, fresh: this.fresh, guide: this.guide?.view() ?? null };
    // While output is still coming, the terminal is where it was, and no question waits yet.
    this.shown = this.finish
      ? { ...this.shown, ...news, cards: this.busy ?? this.cards }
      : { ...news, at, waiting: !!ask || !!pending, cards: this.cards };
    this.page.changed(this.shown);
  }
}

/** Text in lines of at most this many characters, broken at spaces. */
function wrapped(text: string, columns: number): string[] {
  const lines = [''];
  for (const word of text.split(' ')) {
    const last = lines.at(-1)!;
    if (last && last.length + 1 + word.length > columns) lines.push(word);
    else lines[lines.length - 1] = last ? `${last} ${word}` : word;
  }
  return lines;
}

/** The lab's own remarks are dim, and everything a program prints is plain. */
const drawn = ({ kind, text }: Line): string => (kind === 'info' ? dimText(text) : text);

function savedPane(server: number | null, { lead, lines }: Pane): SavedPane {
  const kept = lines.length > SCROLLBACK ? [CUT, ...lines.slice(1 - SCROLLBACK)] : [...lines];
  return { server, lead, lines: kept };
}
