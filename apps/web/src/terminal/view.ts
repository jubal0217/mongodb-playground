/** Where the typed line and its cursor are drawn. xterm.js wraps the text; this counts along. */

export interface Screen {
  write(data: string): void;
  columns(): number;
}

/** What you type is brighter than what the server prints (`term-cmd` in docs/design.md). */
const TYPED = '\x1b[97m';
const PLAIN = '\x1b[0m';
const TAB_STOP = 8;

/** Columns a character takes: two for East Asian wide ones and emoji, none for combining marks. */
export function cells(ch: string): number {
  const cp = ch.codePointAt(0)!;
  if (/\p{Mn}|\p{Me}|\u200b|\u200d/u.test(ch)) return 0;
  const wide =
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x20000 && cp <= 0x3fffd);
  return wide ? 2 : 1;
}

interface Spot {
  row: number;
  col: number;
}

const TOP: Spot = { row: 0, col: 0 };

/** Text as it is sent to the terminal, and where the terminal's cursor ends up. */
function flow(text: string, from: Spot, columns: number): { data: string; end: Spot } {
  let { row, col } = from;
  let data = '';
  for (const ch of text) {
    if (ch === '\n') {
      data += '\r\n';
      row++;
      col = 0;
      continue;
    }
    const wide = ch === '\t' ? TAB_STOP - (col % TAB_STOP) : cells(ch);
    if (col + wide > columns) {
      row++;
      col = 0;
    }
    data += ch === '\t' ? ' '.repeat(wide) : ch;
    col += wide;
    if (col === columns) {
      // The terminal wraps only when more text comes. A space makes it, as readline does.
      data += ' \r';
      row++;
      col = 0;
    }
  }
  return { data, end: { row, col } };
}

const up = (n: number) => (n > 0 ? `\x1b[${n}A` : '');
const down = (n: number) => (n > 0 ? `\x1b[${n}B` : '');
const right = (n: number) => (n > 0 ? `\x1b[${n}C` : '');

/** The prompt with the line typed after it, redrawn in place at each change. */
export class LineView {
  private lead = '';
  private text = '';
  private cursor = 0;
  /** How wide the terminal was at the last draw. */
  private columns: number;
  constructor(private readonly screen: Screen) {
    this.columns = screen.columns();
  }

  /**
   * Starts a line at the terminal's cursor. It begins with `lead`: the prompt, a question, or
   * both. `shown` is the part of `lead` that is on the screen already.
   */
  open(lead: string, shown = ''): void {
    const columns = (this.columns = this.screen.columns());
    this.lead = lead;
    this.text = '';
    this.cursor = 0;
    this.screen.write(flow(lead, TOP, columns).data.slice(flow(shown, TOP, columns).data.length));
  }

  /** Shows the line as it is now, in place of what was drawn before. */
  draw(text: string, cursor: number): void {
    const back = this.toTop();
    this.text = text;
    this.cursor = cursor;
    this.screen.write(back + this.drawn());
  }

  /** Draws the line again after the terminal changed its width. */
  resize(): void {
    this.draw(this.text, this.cursor);
  }

  /** Moves the terminal's cursor behind the text, for the newline or `^C` that ends the line. */
  close(): void {
    const { at, end } = this.spots();
    this.screen.write(down(end.row - at.row) + '\r' + right(end.col));
    this.cursor = this.text.length;
  }

  private spots(): { at: Spot; end: Spot; lead: string; typed: string } {
    const columns = this.screen.columns();
    const lead = flow(this.lead, TOP, columns);
    const at = flow(this.text.slice(0, this.cursor), lead.end, columns).end;
    const typed = flow(this.text, lead.end, columns);
    return { at, end: typed.end, lead: lead.data, typed: typed.data };
  }

  /**
   * Back to where the line starts, clearing it. When the width changes, xterm.js wraps the rows
   * above the cursor's line anew, and leaves that line for the program to draw again.
   */
  private toTop(): string {
    const before = (this.lead + this.text.slice(0, this.cursor)).split('\n');
    const last = before.pop()!;
    const now = this.screen.columns();
    const above = before.reduce((n, l) => n + flow(`${l}\n`, TOP, now).end.row, 0);
    const row = above + flow(last, TOP, this.columns).end.row;
    this.columns = now;
    return `${up(row)}\r\x1b[J`;
  }

  private drawn(): string {
    const { at, end, lead, typed } = this.spots();
    const back = up(end.row - at.row) + '\r' + right(at.col);
    return lead + (typed ? TYPED + typed + PLAIN : '') + back;
  }
}

/** Most names readline puts up without asking (completion-query-items). */
export const ASK_ABOVE = 100;

/** Names in columns, read downwards, as readline lists what Tab found. */
export function columnsOf(names: string[], columns: number): string {
  const width = Math.max(...names.map((n) => widthOf(n))) + 2;
  let across = Math.max(1, Math.floor(columns / width));
  // readline leaves the last column of the screen free.
  if (across > 1 && across * width === columns) across--;
  const rows = Math.ceil(names.length / across);
  let text = '';
  for (let r = 0; r < rows; r++) {
    const row = names.filter((_, k) => k % rows === r);
    text += row.map((n) => n + ' '.repeat(width - widthOf(n))).join('') + '\r\n';
  }
  return text;
}

const widthOf = (text: string) => [...text].reduce((n, ch) => n + cells(ch), 0);
