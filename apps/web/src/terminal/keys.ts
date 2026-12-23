/* eslint-disable no-control-regex -- terminals send keys as control characters. */
export type KeyName =
  | 'enter'
  | 'tab'
  | 'escape'
  | 'interrupt'
  | 'endOfInput'
  | 'clear'
  | 'left'
  | 'right'
  | 'wordLeft'
  | 'wordRight'
  | 'home'
  | 'end'
  | 'up'
  | 'down'
  | 'backspace'
  | 'delete'
  | 'killToEnd'
  | 'killToStart'
  | 'killWord'
  | 'killWordLeft'
  | 'killWordRight'
  | 'yank'
  | 'unknown';

export type Key =
  { kind: 'key'; name: KeyName } | { kind: 'text'; text: string } | { kind: 'paste'; text: string };

/** What each key sends, and what RHEL's /etc/inputrc and readline's emacs mode do with it. */
const SEQUENCES: Record<string, KeyName> = {
  '\r': 'enter',
  '\n': 'enter',
  '\t': 'tab',
  '\x01': 'home',
  '\x02': 'left',
  '\x03': 'interrupt',
  '\x04': 'endOfInput',
  '\x05': 'end',
  '\x06': 'right',
  '\x08': 'backspace',
  '\x0b': 'killToEnd',
  '\x0c': 'clear',
  '\x0e': 'down',
  '\x10': 'up',
  '\x15': 'killToStart',
  '\x17': 'killWord',
  '\x19': 'yank',
  '\x7f': 'backspace',
  '\x1b': 'escape',
  '\x1b[A': 'up',
  '\x1b[B': 'down',
  '\x1b[C': 'right',
  '\x1b[D': 'left',
  '\x1b[H': 'home',
  '\x1b[F': 'end',
  '\x1b[1~': 'home',
  '\x1b[4~': 'end',
  '\x1b[3~': 'delete',
  '\x1b[1;5C': 'wordRight',
  '\x1b[1;5D': 'wordLeft',
  '\x1b[1;3C': 'wordRight',
  '\x1b[1;3D': 'wordLeft',
  '\x1bf': 'wordRight',
  '\x1bb': 'wordLeft',
  '\x1bd': 'killWordRight',
  '\x1b\x7f': 'killWordLeft',
};

const PASTE = /^\x1b\[200~([^]*?)\x1b\[201~/;
/** Any other sequence a terminal sends for a key, or a control character. */
const OTHER = /^(?:\x1b(?:[[O][0-9;?]*[ -/]*[@-~]|[^])|[\x00-\x1f\x7f])/;
const TEXT = /^[^\x00-\x1f\x7f]+/;

/** Splits what xterm.js passes on (one key, text from an input method, or a paste) into keys. */
export function decode(data: string): Key[] {
  const keys: Key[] = [];
  while (data) {
    const paste = PASTE.exec(data);
    const text = TEXT.exec(data)?.[0];
    if (paste) {
      keys.push({ kind: 'paste', text: pasted(paste[1]!) });
      data = data.slice(paste[0].length);
    } else if (text) {
      keys.push({ kind: 'text', text });
      data = data.slice(text.length);
    } else {
      const seq = OTHER.exec(data)?.[0] ?? data[0]!;
      // With application cursor keys on, the arrows come as ESC O instead of ESC [.
      const name = SEQUENCES[seq] ?? SEQUENCES[seq.replace(/^\x1bO/, '\x1b[')] ?? 'unknown';
      keys.push({ kind: 'key', name });
      data = data.slice(seq.length);
    }
  }
  return keys;
}

/** Pasted text with plain newlines, without the last one, so a paste never runs by itself. */
const pasted = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    .replace(/\n+$/, '');
