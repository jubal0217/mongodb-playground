import { collate } from '../collate';
import { byteLength, children, readFile, resolvePath, stat, touchDir } from '../fs';
import type { FileNode } from '../playground';
import { nextRandom } from '../rng';
import type { Call, Cmd } from '../shell/run';
import { allowed, W } from '../users';
import { opts } from './fileops';
import { quote } from './getopt';
import { posixRegExp } from './regex';

/** Splits text into lines; a last line without a newline still counts. */
const lines = (text: string): string[] => {
  if (!text) return [];
  const l = text.split('\n');
  if (l[l.length - 1] === '') l.pop();
  return l;
};

/** Reads `name` ('-' is standard input) as `c.user`, or returns the error. */
function input(c: Call, name: string): { text: string } | { error: string } {
  if (name === '-') return { text: c.stdin };
  const r = readFile(c.s.host, resolvePath(c.s.host, name), c.user);
  return 'error' in r ? { error: r.error } : { text: r.content };
}

/** coreutils' line counts: `-n 5`, `-n -5` (all but the last 5), `-n +5` (from line 5). */
function count(c: Call, prog: string, v: string, what: 'lines' | 'bytes'): number | null {
  if (!/^[+-]?\d+$/.test(v)) {
    c.err(`${prog}: invalid number of ${what}: ${quote(v)}\n`);
    return null;
  }
  return Number(v);
}

/** `-5` as the old way of writing `-n 5`. */
const legacyCount = (argv: string[]) =>
  argv.map((a, k) =>
    k > 0 && /^-\d+$/.test(a) && !/^-[nc]$/.test(argv[k - 1]!) ? `-n${a.slice(1)}` : a,
  );

// ---------------------------------------------------------------------------------------------
// head, tail

export const head: Cmd = (c) => headTail({ ...c, argv: legacyCount(c.argv) }, 'head');
export const tail: Cmd = (c) => headTail({ ...c, argv: legacyCount(c.argv) }, 'tail');

function headTail(c: Call, prog: 'head' | 'tail'): number {
  const o = opts(c, prog, prog === 'head' ? 'n:c:qvz' : 'n:c:qvfFs:z', {
    lines: ['n', 1],
    bytes: ['c', 1],
    quiet: ['q', 0],
    silent: ['q', 0],
    verbose: ['v', 0],
    follow: ['f', 2],
  });
  if (typeof o === 'number') return o;
  const nv = o.val('n');
  const cv = o.val('c');
  const n = nv !== undefined ? count(c, prog, nv, 'lines') : cv !== undefined ? null : 10;
  const bytes = cv !== undefined ? count(c, prog, cv, 'bytes') : null;
  if ((nv !== undefined && n === null) || (cv !== undefined && bytes === null)) return 1;
  const files = o.args.length ? o.args : ['-'];
  let status = 0;
  let first = true;
  for (const f of files) {
    const r = input(c, f);
    if ('error' in r) {
      c.err(
        prog === 'head'
          ? `head: cannot open '${f}' for reading: ${r.error}\n`
          : `tail: cannot open '${f}' for reading: ${r.error}\n`,
      );
      status = 1;
      continue;
    }
    if ((files.length > 1 && !o.has('q')) || o.has('v')) {
      c.out(`${first ? '' : '\n'}==> ${f === '-' ? 'standard input' : f} <==\n`);
    }
    first = false;
    if (bytes !== null) {
      const t = r.text;
      const v = cv!;
      c.out(
        prog === 'head'
          ? v.startsWith('-')
            ? t.slice(0, Math.max(0, t.length + bytes))
            : t.slice(0, bytes)
          : v.startsWith('+')
            ? t.slice(Math.max(0, bytes - 1))
            : t.slice(Math.max(0, t.length - Math.abs(bytes))),
      );
      continue;
    }
    const all = r.text.split(/(?<=\n)/);
    const v = nv ?? '10';
    const k = Math.abs(n!);
    const pick =
      prog === 'head'
        ? v.startsWith('-')
          ? all.slice(0, Math.max(0, all.length - k))
          : all.slice(0, k)
        : v.startsWith('+')
          ? all.slice(Math.max(0, k - 1))
          : all.slice(Math.max(0, all.length - k));
    c.out(pick.join(''));
  }
  if (prog === 'tail' && o.has('f') && c.tty) {
    c.info("(the lab doesn't keep following the file; run tail again to see lines added since)");
  }
  return status;
}

// ---------------------------------------------------------------------------------------------
// wc

export const wc: Cmd = (c) => {
  const o = opts(c, 'wc', 'clwmL', {
    bytes: ['c', 0],
    lines: ['l', 0],
    words: ['w', 0],
    chars: ['m', 0],
    'max-line-length': ['L', 0],
  });
  if (typeof o === 'number') return o;
  let which = ['l', 'w', 'm', 'c', 'L'].filter((k) => o.has(k));
  if (!which.length) which = ['l', 'w', 'c'];
  const files = o.args.length ? o.args : ['-'];
  const rows: { counts: number[]; name: string }[] = [];
  const total = which.map(() => 0);
  let sizes = 0;
  let pipe = false;
  let status = 0;
  for (const f of files) {
    const r = input(c, f);
    if ('error' in r) {
      c.err(`wc: ${f}: ${r.error}\n`);
      status = 1;
      continue;
    }
    const t = r.text;
    const bytes = byteLength(t);
    const counts = which.map((k) =>
      k === 'l'
        ? (t.match(/\n/g) ?? []).length
        : k === 'w'
          ? (t.match(/\S+/g) ?? []).length
          : k === 'm'
            ? [...t].length
            : k === 'c'
              ? bytes
              : Math.max(0, ...t.split('\n').map((l) => l.replace(/\t/g, '        ').length)),
    );
    counts.forEach((n, k) => (total[k]! += n));
    if (f === '-') pipe = true;
    else sizes += bytes;
    rows.push({ counts, name: f === '-' ? '' : f });
  }
  if (rows.length > 1 || (status && rows.length)) rows.push({ counts: total, name: 'total' });
  // coreutils pads to the digits of the files' total size; 7 for a pipe; none for one number.
  let width = Math.max(1, String(sizes).length);
  if (pipe) width = Math.max(width, 7);
  if (which.length === 1 && files.length === 1) width = 1;
  for (const r of rows) {
    const nums = r.counts.map((n) => String(n).padStart(width)).join(' ');
    c.out(`${nums}${r.name ? ' ' + r.name : ''}\n`);
  }
  return status;
};

// ---------------------------------------------------------------------------------------------
// sort

export const sort: Cmd = (c) => {
  const o = opts(c, 'sort', 'bfnrRuVt:k:o:hs', {
    'ignore-leading-blanks': ['b', 0],
    'ignore-case': ['f', 0],
    'numeric-sort': ['n', 0],
    reverse: ['r', 0],
    unique: ['u', 0],
    'version-sort': ['V', 0],
    'field-separator': ['t', 1],
    key: ['k', 1],
    output: ['o', 1],
    'human-numeric-sort': ['h', 0],
    stable: ['s', 0],
  });
  if (typeof o === 'number') return o;
  const sep = o.val('t');
  const keyArg = o.val('k');
  let key: { from: number; to: number | null; n: boolean } | null = null;
  if (keyArg !== undefined) {
    const m = /^(\d+)(?:\.\d+)?([a-zA-Z]*)(?:,(\d+)(?:\.\d+)?([a-zA-Z]*))?$/.exec(keyArg);
    if (m?.[1] === '0' || /^0[.,]/.test(keyArg)) {
      c.err(`sort: field number is zero: invalid field specification ${quote(keyArg)}\n`);
      return 2;
    }
    if (!m) {
      c.err(`sort: invalid number at field start: invalid count at start of ${quote(keyArg)}\n`);
      return 2;
    }
    key = { from: +m[1]!, to: m[3] ? +m[3] : null, n: /n/.test(m[2]! + (m[4] ?? '')) };
  }
  const all: string[] = [];
  for (const f of o.args.length ? o.args : ['-']) {
    const r = input(c, f);
    if ('error' in r) {
      c.err(`sort: cannot read: ${f}: ${r.error}\n`);
      return 2;
    }
    all.push(...lines(r.text));
  }
  const field = (line: string): string => {
    if (!key) return line;
    const parts = sep !== undefined ? line.split(sep) : line.split(/(?=[ \t]+)/);
    const end = key.to ?? parts.length;
    return parts.slice(key.from - 1, end).join(sep ?? '');
  };
  const numeric = o.has('n') || !!key?.n;
  const num = (s: string) => {
    const m = /^\s*(-?\d*\.?\d+)/.exec(s);
    return m ? parseFloat(m[1]!) : 0;
  };
  const cmp = (a: string, b: string): number => {
    const ka = field(a);
    const kb = field(b);
    let r = 0;
    if (numeric) r = num(ka) - num(kb);
    else if (o.has('V')) r = ka.localeCompare(kb, 'en', { numeric: true });
    else r = collate(o.has('f') ? ka.toUpperCase() : ka, o.has('f') ? kb.toUpperCase() : kb);
    if (r === 0 && !o.has('s') && !o.has('u')) r = collate(a, b);
    return o.has('r') ? -r : r;
  };
  let sorted = [...all].sort(cmp);
  if (o.has('u')) sorted = sorted.filter((l, k) => k === 0 || cmp(sorted[k - 1]!, l) !== 0);
  const text = sorted.map((l) => l + '\n').join('');
  const out = o.val('o');
  if (out !== undefined) {
    c.info("(sort -o isn't simulated yet; redirect instead: sort file > out)");
    return 1;
  }
  c.out(text);
  return 0;
};

// ---------------------------------------------------------------------------------------------
// grep

export const grep: Cmd = (c) => {
  const o = opts(
    c,
    'grep',
    'EFGPivwxcLlnhHoqsrRe:f:A:B:C:Zz',
    {
      'extended-regexp': ['E', 0],
      'fixed-strings': ['F', 0],
      'basic-regexp': ['G', 0],
      'perl-regexp': ['P', 0],
      'ignore-case': ['i', 0],
      'invert-match': ['v', 0],
      'word-regexp': ['w', 0],
      'line-regexp': ['x', 0],
      count: ['c', 0],
      'files-without-match': ['L', 0],
      'files-with-matches': ['l', 0],
      'line-number': ['n', 0],
      'no-filename': ['h', 0],
      'with-filename': ['H', 0],
      'only-matching': ['o', 0],
      quiet: ['q', 0],
      silent: ['q', 0],
      'no-messages': ['s', 0],
      recursive: ['r', 0],
      'dereference-recursive': ['R', 0],
      regexp: ['e', 1],
      file: ['f', 1],
      'after-context': ['A', 1],
      'before-context': ['B', 1],
      context: ['C', 1],
      color: ['K', 2],
      colour: ['K', 2],
      null: ['Z', 0],
    },
    2,
  );
  if (typeof o === 'number') return o;
  if (o.has('P') || o.has('f')) {
    c.info(`(grep ${o.has('P') ? '-P' : '-f'} isn't simulated yet)`);
    return 2;
  }
  const args = [...o.args];
  const pats = o.all('e');
  if (!o.has('e')) {
    const p = args.shift();
    if (p === undefined) {
      c.err(
        "Usage: grep [OPTION]... PATTERNS [FILE]...\nTry 'grep --help' for more information.\n",
      );
      return 2;
    }
    pats.push(p);
  }
  const ctx = (k: string) => {
    const v = o.val(k) ?? o.val('C');
    return v === undefined ? 0 : Number(v);
  };
  const after = ctx('A');
  const before = ctx('B');
  const flags = o.has('i') ? 'gi' : 'g';
  const sources = pats.flatMap((p) => p.split('\n'));
  const res: RegExp[] = [];
  for (const p of sources) {
    let src = p;
    if (o.has('F')) src = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    else {
      const r = posixRegExp(p, o.has('E'), flags);
      if (!(r instanceof RegExp)) {
        c.err(`grep: ${r.error}\n`);
        return 2;
      }
      src = r.source;
    }
    if (o.has('w')) src = `(?<![A-Za-z0-9_])(?:${src})(?![A-Za-z0-9_])`;
    if (o.has('x')) src = `^(?:${src})$`;
    res.push(new RegExp(src, flags));
  }
  const matches = (line: string) => res.some((re) => ((re.lastIndex = 0), re.test(line)));

  const recursive = o.has('r') || o.has('R');
  let files = args.length ? args : recursive ? ['.'] : ['-'];
  if (recursive) files = files.flatMap((f) => walkFiles(c, f, !args.length));
  const named = o.has('H') || (!o.has('h') && (files.length > 1 || recursive));
  let status = 1;
  let errors = false;
  for (const f of files) {
    if (f.startsWith('\0')) {
      if (!o.has('s')) c.err(`grep: ${f.slice(1)}\n`);
      errors = true;
      continue;
    }
    const r = input(c, f);
    if ('error' in r) {
      if (!o.has('s')) {
        c.err(
          r.error === 'Is a directory'
            ? `grep: ${f}: Is a directory\n`
            : `grep: ${f}: ${r.error}\n`,
        );
      }
      errors = true;
      continue;
    }
    const name = f === '-' ? '(standard input)' : f;
    const ls = lines(r.text);
    const hit = ls.map((l) => matches(l) !== o.has('v'));
    const n = hit.filter(Boolean).length;
    if (n) status = 0;
    if (o.has('q')) {
      if (n) return 0;
      continue;
    }
    if (o.has('l') || o.has('L')) {
      if (n > 0 === o.has('l')) c.out(`${name}\n`);
      continue;
    }
    if (o.has('c')) {
      c.out(`${named ? name + ':' : ''}${n}\n`);
      continue;
    }
    let lastShown = -1;
    let until = -1;
    ls.forEach((line, k) => {
      const prefix = (sep: string) =>
        `${named ? name + sep : ''}${o.has('n') ? `${k + 1}${sep}` : ''}`;
      if (hit[k]) {
        const from = Math.max(lastShown + 1, k - before);
        if ((before || after) && lastShown >= 0 && from > lastShown + 1) c.out('--\n');
        for (let j = from; j < k; j++) c.out(`${prefix2(named, name, o.has('n'), j)}${ls[j]}\n`);
        if (o.has('o') && !o.has('v')) {
          for (const re of res) {
            re.lastIndex = 0;
            for (const m of line.matchAll(re)) if (m[0]) c.out(`${prefix(':')}${m[0]}\n`);
          }
        } else c.out(`${prefix(':')}${line}\n`);
        lastShown = k;
        until = k + after;
      } else if (k <= until) {
        c.out(`${prefix('-')}${line}\n`);
        lastShown = k;
      }
    });
  }
  return errors && !(o.has('q') && status === 0) ? 2 : status;
};

const prefix2 = (named: boolean, name: string, num: boolean, j: number) =>
  `${named ? name + '-' : ''}${num ? `${j + 1}-` : ''}`;

/** grep -r: the files under a path, or a "\0message" entry for one it can't read. */
function walkFiles(c: Call, arg: string, implicit = false): string[] {
  const host = c.s.host;
  const path = resolvePath(host, arg);
  const st = stat(host, path, c.user, true);
  if (typeof st === 'string') return [`\0${arg}: ${st}`];
  if (!st.dir) return [arg];
  if (!allowed(host, st.node, c.user, 4)) return [`\0${arg}: Permission denied`];
  // Names keep the path as given: `grep -r x .` prints ./file. With no path, grep searches
  // the working directory and prints names without ./ (implicit).
  const base = implicit ? '' : arg.replace(/\/$/, '') + '/';
  return children(host, path)
    .sort(collate)
    .flatMap((n) => walkFiles(c, `${base}${n}`));
}

// ---------------------------------------------------------------------------------------------
// sed

type Addr = { n: number } | { last: true } | { re: RegExp } | { plus: number };
interface SedCmd {
  a1?: Addr;
  a2?: Addr;
  not: boolean;
  op: string;
  /** s: pattern, replacement, flags; y: from, to; a/i/c: text; q: exit status. */
  re?: RegExp;
  repl?: string;
  global?: boolean;
  nth?: number;
  print?: boolean;
  text?: string;
  from?: string;
  to?: string;
  block?: SedCmd[];
  /** For ranges: whether the range is open, per command. */
  active?: boolean;
  end?: number;
}

class SedError extends Error {}

/** Parses a sed script the way GNU sed reports problems: `-e expression #1, char 5: ...`. */
function parseSed(script: string, extended: boolean, expr: number): SedCmd[] {
  let i = 0;
  const fail = (msg: string, at = i): never => {
    throw new SedError(`sed: -e expression #${expr}, char ${at}: ${msg}\n`);
  };
  const ws = () => {
    while (i < script.length && /[ \t]/.test(script[i]!)) i++;
  };
  const delimited = (delim: string, what: string): string => {
    let out = '';
    while (i < script.length && script[i] !== delim) {
      if (script[i] === '\\' && i + 1 < script.length) {
        if (script[i + 1] === delim) {
          out += delim;
          i += 2;
          continue;
        }
        if (script[i + 1] === 'n') {
          out += '\n';
          i += 2;
          continue;
        }
        out += script.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (script[i] === '\n' && what !== 'repl') fail(`unterminated ${what}`);
      out += script[i++];
    }
    if (i >= script.length)
      fail(what === 'address' ? 'unterminated address regex' : "unterminated `s' command");
    i++;
    return out;
  };
  const regex = (src: string, flags: string): RegExp => {
    const r = posixRegExp(src, extended, flags);
    if (!(r instanceof RegExp)) return fail(r.error);
    return r;
  };
  const addr = (): Addr | undefined => {
    if (/\d/.test(script[i] ?? '')) {
      const m = /^\d+/.exec(script.slice(i))![0];
      i += m.length;
      return { n: +m };
    }
    if (script[i] === '$') {
      i++;
      return { last: true };
    }
    if (script[i] === '/' || script[i] === '\\') {
      const d = script[i] === '\\' ? script[++i]! : '/';
      i++;
      const src = delimited(d, 'address');
      let flags = '';
      while (script[i] === 'I') {
        flags += 'i';
        i++;
      }
      return { re: regex(src, flags) };
    }
    return undefined;
  };
  const block = (top: boolean): SedCmd[] => {
    const cmds: SedCmd[] = [];
    for (;;) {
      while (i < script.length && /[ \t\n;]/.test(script[i]!)) i++;
      if (i >= script.length) {
        if (!top) fail("unmatched `{'", 0);
        return cmds;
      }
      if (script[i] === '}') {
        if (top) fail("unexpected `}'", i + 1);
        i++;
        return cmds;
      }
      const cmd: SedCmd = { not: false, op: '' };
      cmd.a1 = addr();
      if (cmd.a1 && script[i] === ',') {
        i++;
        if (script[i] === '+') {
          i++;
          const m = /^\d+/.exec(script.slice(i));
          if (!m) fail("unexpected `,'");
          i += m![0].length;
          cmd.a2 = { plus: +m![0] };
        } else {
          cmd.a2 = addr();
          if (!cmd.a2) fail("unexpected `,'", i);
        }
      }
      ws();
      if (script[i] === '!') {
        cmd.not = true;
        i++;
        ws();
      }
      const op = script[i++];
      if (op === undefined) fail('missing command', i - 1);
      cmd.op = op!;
      switch (op) {
        case '{':
          cmd.block = block(false);
          break;
        case 's': {
          const d = script[i++];
          if (d === undefined || d === '\n' || d === '\\') fail("unterminated `s' command");
          const pat = delimited(d!, 's');
          const repl = delimited(d!, 'repl');
          let flags = '';
          cmd.global = false;
          for (;;) {
            const f = script[i];
            if (f === 'g') cmd.global = true;
            else if (f === 'p') cmd.print = true;
            else if (f === 'i' || f === 'I') flags += 'i';
            else if (f !== undefined && /\d/.test(f)) {
              const m = /^\d+/.exec(script.slice(i))![0];
              cmd.nth = +m;
              i += m.length - 1;
            } else break;
            i++;
          }
          ws();
          if (i < script.length && !/[;\n}#]/.test(script[i]!))
            fail("unknown option to `s'", i + 1);
          cmd.re = regex(pat, flags + 'g');
          cmd.repl = repl;
          break;
        }
        case 'y': {
          const d = script[i++]!;
          cmd.from = delimited(d, "`y' command");
          cmd.to = delimited(d, "`y' command");
          if ([...cmd.from].length !== [...cmd.to].length) {
            fail("strings for `y' command are different lengths");
          }
          break;
        }
        case 'a':
        case 'i':
        case 'c': {
          ws();
          if (script[i] === '\\') {
            i++;
            if (script[i] === '\n') i++;
          }
          const end = script.indexOf('\n', i);
          cmd.text = script.slice(i, end < 0 ? script.length : end).replace(/\\(.)/g, '$1');
          i = end < 0 ? script.length : end;
          if (!cmd.text && end < 0) fail(`expected \\ after \`a', \`c' or \`i'`);
          break;
        }
        case 'q':
        case 'Q': {
          ws();
          const m = /^\d+/.exec(script.slice(i));
          if (m) {
            cmd.end = +m[0];
            i += m[0].length;
          }
          break;
        }
        case 'd':
        case 'p':
        case '=':
        case 'l':
        case 'D':
        case 'P':
        case 'n':
        case 'N':
        case 'h':
        case 'H':
        case 'g':
        case 'G':
        case 'x':
          break;
        case '#': {
          const end = script.indexOf('\n', i);
          i = end < 0 ? script.length : end;
          continue;
        }
        default:
          fail(`unknown command: \`${op}'`, i);
      }
      ws();
      if (i < script.length && !/[;\n}]/.test(script[i]!) && !'aic'.includes(op!)) {
        fail('extra characters after command', i + 1);
      }
      cmds.push(cmd);
    }
  };
  return block(true);
}

/** The replacement text for one match: `&`, `\1` to `\9`, `\n`. */
function replacement(repl: string, m: RegExpExecArray): string {
  return repl.replace(/\\([0-9&\\n t])|&/g, (all, e: string | undefined) => {
    if (all === '&') return m[0];
    if (e === 'n') return '\n';
    if (e === 't') return '\t';
    if (e === '&' || e === '\\') return e;
    if (e && /\d/.test(e)) return m[+e] ?? '';
    return all;
  });
}

/** `l`: the line with C escapes, cut at 69 characters with `\`, and a `$` at the end. */
function sedList(line: string): string {
  const names: Record<string, string> = {
    '\\': '\\\\',
    '\t': '\\t',
    '\b': '\\b',
    '\f': '\\f',
    '\r': '\\r',
    '\v': '\\v',
  };
  const esc = [...line]
    .map((ch) => names[ch] ?? (ch === String.fromCharCode(7) ? '\\a' : ch))
    .join('');
  const out: string[] = [];
  let rest = esc;
  while (rest.length > 69) {
    out.push(rest.slice(0, 69) + '\\');
    rest = rest.slice(69);
  }
  out.push(rest + '$');
  return out.join('\n') + '\n';
}

export const sed: Cmd = (c) => {
  const argv = c.argv.slice(1);
  let quiet = false;
  let extended = false;
  let inPlace: string | null = null;
  const scripts: string[] = [];
  const files: string[] = [];
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k]!;
    if (a === '--') {
      files.push(...argv.slice(k + 1));
      break;
    }
    if (a === '-n' || a === '--quiet' || a === '--silent') quiet = true;
    else if (a === '-E' || a === '-r' || a === '--regexp-extended') extended = true;
    else if (a === '-e' || a === '--expression') {
      if (k + 1 >= argv.length) {
        c.err("sed: option requires an argument -- 'e'\n" + SED_USAGE);
        return 1;
      }
      scripts.push(argv[++k]!);
    } else if (a.startsWith('--expression=')) scripts.push(a.slice(13));
    else if (a.startsWith('-i') || a.startsWith('--in-place')) {
      inPlace = a.startsWith('-i') ? a.slice(2) : a.slice(11);
    } else if (/^-[nErse]+$/.test(a) && a.length > 2) {
      for (const ch of a.slice(1)) {
        if (ch === 'n') quiet = true;
        else if (ch === 'E' || ch === 'r') extended = true;
        else if (ch === 'e') {
          scripts.push(argv[++k] ?? '');
        }
      }
    } else if (a === '-s' || a === '--separate' || a === '-u') continue;
    else if (a.startsWith('-') && a !== '-') {
      const bad = a.startsWith('--') ? `unrecognized option '${a}'` : `invalid option -- '${a[1]}'`;
      c.err(`sed: ${bad}\n${SED_USAGE}`);
      return 1;
    } else files.push(a);
  }
  if (!scripts.length) {
    const s = files.shift();
    if (s === undefined) {
      c.err(SED_USAGE);
      c.info('(the real sed lists all its options here)');
      return 1;
    }
    scripts.push(s);
  }
  let prog: SedCmd[] = [];
  try {
    scripts.forEach((s, k) => (prog = prog.concat(parseSed(s, extended, k + 1))));
  } catch (e) {
    if (e instanceof SedError) {
      c.err(e.message);
      return 1;
    }
    throw e;
  }
  if (inPlace !== null && !files.length) {
    c.err('sed: no input files\n');
    return 1;
  }
  if (inPlace !== null && inPlace !== '') {
    c.info("(sed -i with a backup suffix isn't simulated yet; copy the file first with cp)");
    return 1;
  }
  const host = c.s.host;
  let status = 0;
  const run = (text: string, sink: (t: string) => void): number | null => {
    const ls = lines(text);
    return runSed(prog, ls, quiet, sink);
  };
  if (inPlace !== null) {
    for (const f of files) {
      const path = resolvePath(host, f);
      const r = readFile(host, path, c.user);
      if ('error' in r) {
        c.err(`sed: can't read ${f}: ${r.error}\n`);
        status = 2;
        continue;
      }
      const dir = path.slice(0, path.lastIndexOf('/')) || '/';
      const d = host.fs.dirs[dir]!;
      if (!allowed(host, d, c.user, W)) {
        const name =
          'sed' +
          Array.from(
            { length: 6 },
            () => TEMP[Math.floor(nextRandom(c.s.playground) * TEMP.length)],
          ).join('');
        c.err(
          `sed: couldn't open temporary file ${dir === '/' ? '' : dir}/${name}: Permission denied\n`,
        );
        return 4;
      }
      let out = '';
      const q = run(r.content, (t) => (out += t));
      // sed -i writes a new file and renames it over the old one: the owner becomes whoever ran
      // sed (root keeps the old one), the mode and SELinux context are copied across.
      const node = host.fs.files[path] as FileNode;
      node.content = out;
      delete node.size;
      node.mtime = c.s.playground.start + c.s.playground.clock;
      if (c.user !== 'root') node.owner = c.user;
      touchDir(host, dir);
      if (q !== null) return q;
    }
    return status;
  }
  let text = '';
  for (const f of files.length ? files : ['-']) {
    const r = input(c, f);
    if ('error' in r) {
      c.err(`sed: can't read ${f}: ${r.error}\n`);
      status = 2;
      continue;
    }
    text += r.text && !r.text.endsWith('\n') ? r.text + '\n' : r.text;
  }
  const q = run(text, c.out);
  return q ?? status;
};

const TEMP = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

const SED_USAGE = 'Usage: sed [OPTION]... {script-only-if-no-other-script} [input-file]...\n\n';

/** Runs the commands over the lines. Returns q's exit status if it quit, else null. */
function runSed(
  prog: SedCmd[],
  ls: string[],
  quiet: boolean,
  out: (t: string) => void,
): number | null {
  const total = ls.length;
  for (let k = 0; k < total; k++) {
    const r = runLine(prog, ls[k]!, k + 1, k + 1 === total, quiet, out);
    if (r.quit !== null) return r.quit;
  }
  return null;
}

function matchAddr(a: Addr, line: string, n: number, last: boolean): boolean {
  if ('n' in a) return a.n === n;
  if ('last' in a) return last;
  if ('re' in a) {
    a.re.lastIndex = 0;
    return a.re.test(line);
  }
  return false;
}

function selected(cmd: SedCmd, line: string, n: number, last: boolean): boolean {
  let hit: boolean;
  if (!cmd.a1) hit = true;
  else if (!cmd.a2) hit = matchAddr(cmd.a1, line, n, last);
  else if (cmd.active) {
    const a2 = cmd.a2;
    const done =
      'plus' in a2 ? n >= cmd.end! : 'n' in a2 ? n >= a2.n : matchAddr(a2, line, n, last);
    if (done || ('n' in a2 && n > a2.n)) cmd.active = false;
    hit = true;
  } else if (matchAddr(cmd.a1, line, n, last)) {
    const a2 = cmd.a2;
    if ('plus' in a2) {
      cmd.end = n + a2.plus;
      cmd.active = a2.plus > 0;
    } else cmd.active = !('n' in a2 && a2.n <= n);
    hit = true;
  } else hit = false;
  return hit !== cmd.not;
}

function runLine(
  prog: SedCmd[],
  line: string,
  n: number,
  last: boolean,
  quiet: boolean,
  out: (t: string) => void,
): { quit: number | null } {
  let space = line;
  const after: string[] = [];
  let deleted = false;
  const exec = (cmds: SedCmd[]): 'next' | 'quit' | 'Quit' | null => {
    for (const cmd of cmds) {
      if (!selected(cmd, space, n, last)) continue;
      switch (cmd.op) {
        case '{': {
          const r = exec(cmd.block!);
          if (r) return r;
          break;
        }
        case 's': {
          const re = cmd.re!;
          re.lastIndex = 0;
          let count = 0;
          let changed = false;
          space = space.replace(re, (...args) => {
            count++;
            const want = cmd.nth ?? 1;
            if (count === want || (cmd.global && count >= want)) {
              changed = true;
              const groups = args.slice(0, -2) as string[];
              const m = Object.assign(groups, {
                index: 0,
                input: '',
              }) as unknown as RegExpExecArray;
              return replacement(cmd.repl!, m);
            }
            return args[0] as string;
          });
          if (changed && cmd.print) out(space + '\n');
          break;
        }
        case 'y': {
          const from = [...cmd.from!];
          const to = [...cmd.to!];
          space = [...space].map((ch) => (from.includes(ch) ? to[from.indexOf(ch)]! : ch)).join('');
          break;
        }
        case 'd':
          deleted = true;
          return 'next';
        case 'p':
          out(space + '\n');
          break;
        case '=':
          out(`${n}\n`);
          break;
        case 'l':
          out(sedList(space));
          break;
        case 'a':
          after.push(cmd.text! + '\n');
          break;
        case 'i':
          out(cmd.text! + '\n');
          break;
        case 'c':
          if (!cmd.a2 || !cmd.active) out(cmd.text! + '\n');
          deleted = true;
          return 'next';
        case 'q':
          return 'quit';
        case 'Q':
          deleted = true;
          return 'Quit';
        default:
          break;
      }
    }
    return null;
  };
  const r = exec(prog);
  if (!deleted && !quiet) out(space + '\n');
  for (const a of after) out(a);
  if (r === 'quit' || r === 'Quit') {
    const q = prog.find((p) => p.op === 'q' || p.op === 'Q');
    return { quit: q?.end ?? 0 };
  }
  return { quit: null };
}
