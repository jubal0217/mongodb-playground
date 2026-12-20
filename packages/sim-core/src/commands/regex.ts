/**
 * POSIX regular expressions (basic, as grep and sed take them by default, or extended with -E)
 * turned into JavaScript ones, with the GNU extensions (\+ \? \| \< \> \w \s \b) the tools take.
 * Returns the error text glibc's regcomp gives for the common mistakes.
 */
export function posixRegExp(
  src: string,
  extended: boolean,
  flags: string,
): RegExp | { error: string } {
  let out = '';
  let depth = 0;
  let atStart = true;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    const start = atStart;
    atStart = false;
    if (ch === '[') {
      const end = bracketEnd(src, i);
      if (end < 0) return { error: 'Invalid regular expression' };
      out += bracket(src.slice(i + 1, end));
      i = end;
      continue;
    }
    if (ch === '\\') {
      const n = src[++i];
      if (n === undefined) return { error: 'Trailing backslash' };
      if (!extended && n === '(') {
        depth++;
        out += '(';
        atStart = true;
      } else if (!extended && n === ')') {
        if (!depth--) return { error: 'Unmatched ) or \\)' };
        out += ')';
      } else if (!extended && n === '|') {
        out += '|';
        atStart = true;
      } else if (!extended && (n === '{' || n === '}')) out += n;
      else if (!extended && (n === '+' || n === '?')) out += n;
      else if (n === '<' || n === '>') out += '\\b';
      else if ('wWsSbB'.includes(n) || /[1-9]/.test(n)) out += '\\' + n;
      else if (n === 'n') out += '\\n';
      else if (n === 't') out += '\\t';
      else out += escape(n);
      continue;
    }
    if (extended) {
      if (ch === '(') {
        depth++;
        atStart = true;
        out += '(';
      } else if (ch === ')') {
        if (!depth--) return { error: 'Unmatched ) or \\)' };
        out += ')';
      } else if (ch === '|') {
        atStart = true;
        out += '|';
      } else if (ch === '{' && !/^\{\d*(,\d*)?\}/.test(src.slice(i))) out += '\\{';
      else if ('*+?'.includes(ch) && start) out += '\\' + ch;
      else out += ch === '}' && !/\{\d*(,\d*)?$/.test(src.slice(0, i)) ? '\\}' : ch;
      if (ch === '^') atStart = true;
      continue;
    }
    if (ch === '*' && start) out += '\\*';
    else if ('+?(){}|'.includes(ch)) out += '\\' + ch;
    else out += ch;
    if (ch === '^') atStart = true;
  }
  if (depth > 0) return { error: 'Unmatched ( or \\(' };
  try {
    return new RegExp(out, flags);
  } catch {
    return { error: 'Invalid regular expression' };
  }
}

const escape = (ch: string) => ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

const CLASSES: Record<string, string> = {
  alpha: 'A-Za-z',
  digit: '0-9',
  alnum: 'A-Za-z0-9',
  upper: 'A-Z',
  lower: 'a-z',
  space: ' \\t\\n\\r\\f\\v',
  blank: ' \\t',
  punct: '!-\\/:-@\\[-`{-~',
  xdigit: '0-9A-Fa-f',
};

/** Where a bracket expression starting at `i` ends: `]` first (or after `^`) is a member. */
function bracketEnd(src: string, i: number): number {
  let j = i + 1;
  if (src[j] === '^') j++;
  if (src[j] === ']') j++;
  while (j < src.length) {
    if (src[j] === '[' && /[:.=]/.test(src[j + 1] ?? '')) {
      const close = src.indexOf(src[j + 1]! + ']', j + 2);
      if (close < 0) return -1;
      j = close + 2;
      continue;
    }
    if (src[j] === ']') return j;
    j++;
  }
  return -1;
}

function bracket(body: string): string {
  let neg = '';
  if (body.startsWith('^')) {
    neg = '^';
    body = body.slice(1);
  }
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const m = /^\[:(\w+):\]/.exec(body.slice(i));
    if (m) {
      out += CLASSES[m[1]!] ?? '';
      i += m[0].length - 1;
      continue;
    }
    const ch = body[i]!;
    out += ch === '\\' || ch === ']' || ch === '[' || (ch === '^' && i === 0) ? '\\' + ch : ch;
  }
  return `[${neg}${out}]`;
}
