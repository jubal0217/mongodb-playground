/** Where the typed line and its cursor are drawn. xterm.js wraps the text; this counts along. */

export interface Screen {
  write(data: string): void;
  columns(): number;
  rows(): number;
}

/** What you type is brighter than what the server prints (`term-cmd` in docs/design.md). */
const TYPED = '\x1b[97m';
const DIM = '\x1b[90m';
const PLAIN = '\x1b[0m';

const colour = (code: string) => (text: string) =>
  text
    .split('\n')
    .map((line) => line && code + line + PLAIN)
    .join('\n');
export const typedText = colour(TYPED);
/** The lab's own remarks. */
export const dimText = colour(DIM);
/** Text without the codes that colour it. */
// eslint-disable-next-line no-control-regex
export const uncoloured = (text: string) => text.replace(/\x1b\[[\d;]*m/g, '');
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
  /** The row the terminal's cursor is on, counted from the one the line starts on. */
  private row = 0;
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
    this.columns = this.screen.columns();
    this.lead = lead;
    this.text = '';
    const { data, end } = flow(lead, TOP, this.columns);
    this.row = end.row;
    this.screen.write(data.slice(flow(shown, TOP, this.columns).data.length));
  }

  /** Shows the line as it is now, redrawn from the first character that changed. */
  draw(text: string, cursor: number): void {
    const lead = flow(this.lead, TOP, this.columns).end;
    let same = sameUntil(this.text, text);
    let from = flow(text.slice(0, same), lead, this.columns).end;
    if (same && from.col === 0 && text[same - 1] !== '\n') {
      // Clearing a row from its first column cuts it off from the row it continues, and copied
      // text gets a line break there. So the character before is drawn again too.
      same = sameUntil(text.slice(0, same - 1), text);
      from = flow(text.slice(0, same), lead, this.columns).end;
    }
    const old = this.end();
    let data: string;
    if (from.row < old.row - this.screen.rows() + 1) {
      // That row has scrolled off the top, out of the cursor's reach. The line is drawn again below.
      data = `${down(old.row - this.row)}\r\n${this.whole(text)}`;
    } else {
      const go = from.row < this.row ? up(this.row - from.row) : down(from.row - this.row);
      const rest = flow(text.slice(same), from, this.columns).data;
      data = `${go}\r${right(from.col)}\x1b[J${rest && TYPED + rest + PLAIN}`;
    }
    this.text = text;
    this.screen.write(data + this.place(cursor));
  }

  /**
   * Draws the line again after the terminal changed its width. xterm.js has wrapped the lines
   * above the cursor's anew, and leaves the one with the cursor to the program.
   */
  resize(cursor: number): void {
    const above = (this.lead + this.text.slice(0, cursor)).split('\n').slice(0, -1);
    const height = (columns: number) =>
      above.reduce((n, l) => n + flow(`${l}\n`, TOP, columns).end.row, 0);
    const within = this.row - height(this.columns);
    this.columns = this.screen.columns();
    const back = up(height(this.columns) + within);
    this.screen.write(`${back}\r\x1b[J${this.whole(this.text)}${this.place(cursor)}`);
  }

  /** Moves the terminal's cursor behind the text, for the newline or `^C` that ends the line. */
  close(): void {
    const { row, col } = this.end();
    this.screen.write(`${down(row - this.row)}\r${right(col)}`);
    this.row = row;
  }

  private end(text = this.text): Spot {
    return flow(text, flow(this.lead, TOP, this.columns).end, this.columns).end;
  }

  private whole(text: string): string {
    const lead = flow(this.lead, TOP, this.columns);
    const typed = flow(text, lead.end, this.columns).data;
    return lead.data + (typed && TYPED + typed + PLAIN);
  }

  /** From the end of the text to `cursor`, or as near as the rows on the screen allow. */
  private place(cursor: number): string {
    const at = this.end(this.text.slice(0, cursor));
    const end = this.end();
    this.row = Math.max(at.row, end.row - this.screen.rows() + 1);
    return `${up(end.row - this.row)}\r${right(this.row === at.row ? at.col : 0)}`;
  }
}

/** How far two texts are the same, up to a whole character with its combining marks. */
function sameUntil(a: string, b: string): number {
  let n = 0;
  while (n < a.length && a[n] === b[n]) n++;
  const splits = (text: string) =>
    /^[\udc00-\udfff\p{Mn}\p{Me}\u200d]/u.test(text.slice(n)) ||
    /^[\udc00-\udfff]/.test(text.slice(n));
  while (n > 0 && (splits(a) || splits(b))) n--;
  return n;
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
