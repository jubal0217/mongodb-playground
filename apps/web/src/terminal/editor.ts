import type { KeyName } from './keys';

/**
 * The line being typed, edited the way readline does it in bash: one kill buffer, and history
 * lines that keep changes made to them until Enter.
 */
export class LineEditor {
  text = '';
  cursor = 0;
  private killed = '';
  /** The last key killed text too, so the next kill adds to the same buffer. */
  private killing = false;
  /** Lines from the history as they are now, by index. The line being typed comes after them. */
  private drafts = new Map<number, string>();
  private at: number | null = null;

  /** `history` gives the shell's lines, oldest first. */
  constructor(private readonly history: () => readonly string[]) {}

  set(text: string, cursor = text.length): void {
    this.text = text;
    this.cursor = cursor;
  }

  insert(text: string): void {
    this.killing = false;
    this.set(
      this.text.slice(0, this.cursor) + text + this.text.slice(this.cursor),
      this.cursor + text.length,
    );
  }

  /** The finished line, and an empty one in its place. */
  take(): string {
    const { text } = this;
    this.set('');
    this.at = null;
    this.drafts.clear();
    this.killing = false;
    return text;
  }

  /** The finished answer to a question for a password. Ctrl+Y can't bring any of it back. */
  takeSecret(): string {
    this.killed = '';
    return this.take();
  }

  /** Does what a key does to the line. False when it can do nothing, and the bell rings. */
  press(key: KeyName): boolean {
    const { text, cursor } = this;
    const killing = this.killing;
    this.killing = false;
    switch (key) {
      case 'left':
        return this.move(before(text, cursor));
      case 'right':
        return this.move(after(text, cursor));
      case 'home':
        this.cursor = 0;
        return true;
      case 'end':
        this.cursor = text.length;
        return true;
      case 'wordLeft':
        return this.move(wordStart(text, cursor));
      case 'wordRight':
        return this.move(wordEnd(text, cursor));
      case 'backspace':
        return this.cut(before(text, cursor), cursor);
      case 'delete':
        return this.cut(cursor, after(text, cursor));
      case 'killToEnd':
        return this.kill(cursor, text.length, killing);
      case 'killToStart':
        return this.kill(0, cursor, killing);
      case 'killWord':
        return this.kill(text.slice(0, cursor).search(/\S*\s*$/), cursor, killing);
      case 'killWordLeft':
        return this.kill(wordStart(text, cursor), cursor, killing);
      case 'killWordRight':
        return this.kill(cursor, wordEnd(text, cursor), killing);
      case 'yank':
        this.insert(this.killed);
        return this.killed !== '';
      case 'up':
        return this.recall(-1);
      case 'down':
        return this.recall(1);
      default:
        return false;
    }
  }

  private move(to: number): boolean {
    if (to === this.cursor) return false;
    this.cursor = to;
    return true;
  }

  private cut(from: number, to: number): boolean {
    if (from === to) return false;
    this.set(this.text.slice(0, from) + this.text.slice(to), from);
    return true;
  }

  private kill(from: number, to: number, more: boolean): boolean {
    const part = this.text.slice(from, to);
    if (!more) this.killed = part;
    else if (from < this.cursor) this.killed = part + this.killed;
    else this.killed += part;
    this.killing = true;
    return this.cut(from, to);
  }

  private recall(step: 1 | -1): boolean {
    const lines = this.history();
    const at = this.at ?? lines.length;
    const to = at + step;
    if (to < 0 || to > lines.length) return false;
    this.drafts.set(at, this.text);
    this.at = to;
    this.set(this.drafts.get(to) ?? lines[to] ?? '');
    return true;
  }
}

/** Where the character before `at` starts, and where the one after it ends: two units for some. */
const before = (text: string, at: number): number =>
  at - (/[\ud800-\udbff][\udc00-\udfff]$/.test(text.slice(0, at)) ? 2 : at > 0 ? 1 : 0);
const after = (text: string, at: number): number =>
  Math.min(text.length, at + (text.codePointAt(at)! > 0xffff ? 2 : 1));

/** Alt+B and Alt+F move by letters and digits. Ctrl+W goes by spaces instead. */
const wordStart = (text: string, at: number): number =>
  text.slice(0, at).search(/[\p{L}\p{N}]*[^\p{L}\p{N}]*$/u);
const wordEnd = (text: string, at: number): number =>
  at + /^[^\p{L}\p{N}]*[\p{L}\p{N}]*/u.exec(text.slice(at))![0].length;
