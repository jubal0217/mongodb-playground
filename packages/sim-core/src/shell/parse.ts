/**
 * The part of bash's grammar the lab needs: words with quotes, braces and expansions, pipes, `&&`,
 * `||`, `;`, redirects and heredocs. Input that bash would keep reading (an open quote, a trailing
 * pipe, a heredoc without its end line) comes back as `incomplete`, so the terminal can show `> `.
 */

export type Part =
  | { t: 'lit'; v: string; q: boolean }
  | { t: 'var'; name: string; q: boolean }
  | { t: 'sub'; src: string; q: boolean }
  /** `~`, or `~USER`. */
  | { t: 'tilde'; user?: string };
export type Word = Part[];

export interface Redirect {
  fd: number;
  op: '<' | '>' | '>>' | '>&' | '<<';
  /** The file, the fd to copy for `>&`, or the heredoc's body. */
  target: Word;
}

export interface Command {
  assigns: { name: string; value: Word }[];
  words: Word[];
  redirects: Redirect[];
}

export type Pipeline = Command[];
export interface AndOr {
  first: Pipeline;
  rest: { op: '&&' | '||'; pipeline: Pipeline }[];
}
export type Script = AndOr[];

export type ParseResult =
  | { kind: 'ok'; script: Script }
  | { kind: 'incomplete'; open?: Open }
  | { kind: 'error'; token: string }
  | { kind: 'unsupported'; what: string };

/** What bash is still looking for: a closing quote or bracket, or a heredoc's end line. */
export type Open = { quote: string } | { heredoc: string };

class Incomplete {
  constructor(readonly open?: Open) {}
}
class SyntaxError {
  constructor(readonly token: string) {}
}
class Unsupported {
  constructor(readonly what: string) {}
}

type Token = { k: 'word'; w: Word } | { k: 'op'; v: string } | { k: 'nl' } | { k: 'eof' };

const OPS = [
  '&&',
  '||',
  '<<<',
  '<<-',
  '<<',
  '>>',
  '>&',
  '&>>',
  '&>',
  '|',
  '&',
  ';',
  '<',
  '>',
  '(',
  ')',
];
const META = new Set([' ', '\t', '\n', '|', '&', ';', '<', '>', '(', ')']);
const NAME = /^[A-Za-z_][A-Za-z0-9_]*/;
const TILDE = /^~([a-z_][a-z0-9_-]*)?(?=[/\s|&;<>()]|$)/;

/** Words that start a compound command when they come first, unquoted. The lab runs none. */
const RESERVED: Record<string, string> = {
  for: 'loops',
  while: 'loops',
  until: 'loops',
  select: 'loops',
  if: 'if statements',
  case: 'case statements',
  function: 'functions',
  coproc: 'coprocesses',
  '{': 'command groups',
  '[[': '[[ ]] tests',
  '!': 'commands with ! in front',
  time: 'the time keyword',
};

interface PendingHeredoc {
  redirect: Redirect;
  delim: string;
  strip: boolean;
  expand: boolean;
}

class Lexer {
  i = 0;
  heredocs: PendingHeredoc[] = [];
  constructor(readonly src: string) {}

  next(): Token {
    const s = this.src;
    for (;;) {
      while (s[this.i] === ' ' || s[this.i] === '\t') this.i++;
      if (s[this.i] === '\\' && s[this.i + 1] === '\n') this.i += 2;
      else if (s[this.i] === '\\' && this.i + 1 === s.length) throw new Incomplete();
      else break;
    }
    if (s[this.i] === '#') while (this.i < s.length && s[this.i] !== '\n') this.i++;
    if (this.i >= s.length) {
      if (this.heredocs.length) throw new Incomplete({ heredoc: this.heredocs[0]!.delim });
      return { k: 'eof' };
    }
    if (s[this.i] === '\n') {
      this.i++;
      this.readHeredocs();
      return { k: 'nl' };
    }
    const io = /^\d+(?=[<>])/.exec(s.slice(this.i));
    if (io) {
      this.i += io[0].length;
      return { k: 'op', v: io[0] };
    }
    const op = OPS.find((o) => s.startsWith(o, this.i));
    if (op) {
      if (op === '<<<') throw new Unsupported('here strings');
      this.i += op.length;
      return { k: 'op', v: op };
    }
    return { k: 'word', w: this.word() };
  }

  private word(): Word {
    const s = this.src;
    const parts: Word = [];
    const lit = (v: string, q: boolean) => {
      const last = parts[parts.length - 1];
      if (last?.t === 'lit' && last.q === q) last.v += v;
      else parts.push({ t: 'lit', v, q });
    };
    while (this.i < s.length && !META.has(s[this.i]!)) {
      const c = s[this.i]!;
      if (c === "'") {
        const end = s.indexOf("'", this.i + 1);
        if (end < 0) throw new Incomplete({ quote: "'" });
        lit(s.slice(this.i + 1, end), true);
        this.i = end + 1;
      } else if (c === '"') {
        this.i++;
        this.doubleQuoted(parts, lit);
      } else if (c === '\\') {
        if (this.i + 1 >= s.length) throw new Incomplete();
        if (s[this.i + 1] !== '\n') lit(s[this.i + 1]!, true);
        this.i += 2;
      } else if (c === '$') {
        this.dollar(parts, lit, false);
      } else if (c === '`') {
        this.backquoted(parts, false);
      } else if (c === '~' && parts.length === 0 && TILDE.test(s.slice(this.i))) {
        const user = TILDE.exec(s.slice(this.i))![1];
        parts.push(user ? { t: 'tilde', user } : { t: 'tilde' });
        this.i += 1 + (user?.length ?? 0);
      } else {
        lit(c, false);
        this.i++;
      }
    }
    return parts;
  }

  /** `...` with backquotes: `$(...)` in its older form, where a backslash escapes ` $ and \. */
  backquoted(parts: Word, q: boolean): void {
    const m = /^`((?:[^`\\]|\\[^])*)`/.exec(this.src.slice(this.i));
    if (!m) throw new Incomplete({ quote: '`' });
    parts.push({ t: 'sub', src: m[1]!.replace(/\\([`$\\])/g, '$1'), q });
    this.i += m[0].length;
  }

  private doubleQuoted(parts: Word, lit: (v: string, q: boolean) => void): void {
    const s = this.src;
    for (;;) {
      if (this.i >= s.length) throw new Incomplete({ quote: '"' });
      const c = s[this.i]!;
      if (c === '"') {
        this.i++;
        if (!parts.length) lit('', true);
        return;
      }
      if (c === '\\' && '$`"\\\n'.includes(s[this.i + 1] ?? '')) {
        if (s[this.i + 1] !== '\n') lit(s[this.i + 1]!, true);
        this.i += 2;
      } else if (c === '$') {
        this.dollar(parts, lit, true);
      } else if (c === '`') {
        this.backquoted(parts, true);
      } else {
        lit(c, true);
        this.i++;
      }
    }
  }

  /** `$NAME`, `${NAME}`, `$?` and friends, or `$(...)`. */
  dollar(parts: Word, lit: (v: string, q: boolean) => void, q: boolean): void {
    const s = this.src;
    const rest = s.slice(this.i + 1);
    if (rest.startsWith('((')) throw new Unsupported('arithmetic');
    if (rest.startsWith('(')) {
      const end = matchParen(s, this.i + 2);
      parts.push({ t: 'sub', src: s.slice(this.i + 2, end), q });
      this.i = end + 1;
    } else if (rest.startsWith('{')) {
      const end = s.indexOf('}', this.i);
      if (end < 0) throw new Incomplete({ quote: '}' });
      const name = s.slice(this.i + 2, end);
      if (!/^([A-Za-z_][A-Za-z0-9_]*|[?$#@*!0-9])$/.test(name))
        throw new Unsupported('${...} with more than a name in it');
      parts.push({ t: 'var', name, q });
      this.i = end + 1;
    } else if (NAME.test(rest)) {
      const name = NAME.exec(rest)![0];
      parts.push({ t: 'var', name, q });
      this.i += 1 + name.length;
    } else if (/^[?$#@*!0-9]/.test(rest)) {
      parts.push({ t: 'var', name: rest[0]!, q });
      this.i += 2;
    } else {
      lit('$', q);
      this.i++;
    }
  }

  private readHeredocs(): void {
    for (const h of this.heredocs.splice(0)) {
      const lines: string[] = [];
      for (;;) {
        if (this.i >= this.src.length) throw new Incomplete({ heredoc: h.delim });
        let end = this.src.indexOf('\n', this.i);
        if (end < 0) end = this.src.length;
        let line = this.src.slice(this.i, end);
        this.i = Math.min(end + 1, this.src.length);
        if (h.strip) line = line.replace(/^\t+/, '');
        if (line === h.delim) break;
        lines.push(line);
        if (end === this.src.length) throw new Incomplete({ heredoc: h.delim });
      }
      const body = lines.map((l) => l + '\n').join('');
      h.redirect.target = h.expand ? heredocWord(body) : [{ t: 'lit', v: body, q: true }];
    }
  }
}

/** Index of the `)` that closes a `$(` whose contents start at `from`. */
function matchParen(s: string, from: number): number {
  let depth = 1;
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') i++;
    else if (c === "'") {
      i = s.indexOf("'", i + 1);
      if (i < 0) break;
    } else if (c === '"') {
      for (i++; i < s.length && s[i] !== '"'; i++) if (s[i] === '\\') i++;
    } else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i;
  }
  throw new Incomplete({ quote: ')' });
}

/** A heredoc body with an unquoted delimiter: `$` expansions work, quotes are plain text. */
function heredocWord(body: string): Word {
  const lx = new Lexer(body);
  const parts: Word = [];
  const lit = (v: string) => {
    const last = parts[parts.length - 1];
    if (last?.t === 'lit') last.v += v;
    else parts.push({ t: 'lit', v, q: true });
  };
  while (lx.i < body.length) {
    const c = body[lx.i]!;
    if (c === '\\' && '$`\\\n'.includes(body[lx.i + 1] ?? '')) {
      if (body[lx.i + 1] !== '\n') lit(body[lx.i + 1]!);
      lx.i += 2;
    } else if (c === '$') lx.dollar(parts, lit, true);
    else if (c === '`') lx.backquoted(parts, true);
    else {
      lit(c);
      lx.i++;
    }
  }
  return parts;
}

/** An expansion as it was typed. */
export function source(p: Exclude<Part, { t: 'lit' }>): string {
  if (p.t === 'tilde') return `~${p.user ?? ''}`;
  return p.t === 'var' ? `$${p.name}` : `$(${p.src})`;
}

/**
 * bash's brace expansion, which comes before every other one: `a{b,c}` is `ab ac`, and `{1..3}` is
 * `1 2 3`. Braces that are quoted, or hold neither a comma nor a range, stay as they are.
 */
function braces(word: Word): Word[] {
  // One entry per unquoted character; every other part stays whole.
  const items = word.flatMap((p): (string | Part)[] => (p.t === 'lit' && !p.q ? [...p.v] : [p]));
  const join = (xs: (string | Part)[]): Word => {
    const out: Word = [];
    for (const x of xs) {
      const last = out[out.length - 1];
      if (typeof x !== 'string') out.push(x);
      else if (last?.t === 'lit' && !last.q) last.v += x;
      else out.push({ t: 'lit', v: x, q: false });
    }
    return out;
  };
  for (let open = items.indexOf('{'); open >= 0; open = items.indexOf('{', open + 1)) {
    const cuts = [open];
    let depth = 0;
    let close = open + 1;
    for (; close < items.length && !(items[close] === '}' && depth === 0); close++) {
      if (items[close] === '{') depth++;
      else if (items[close] === '}') depth--;
      else if (items[close] === ',' && depth === 0) cuts.push(close);
    }
    if (close >= items.length) continue;
    const inside = items.slice(open + 1, close);
    const range = inside.every((x) => typeof x === 'string')
      ? /^(-?\d{1,4})\.\.(-?\d{1,4})$/.exec(inside.join(''))
      : null;
    let alts: (string | Part)[][];
    if (cuts.length > 1) alts = cuts.map((c, k) => items.slice(c + 1, cuts[k + 1] ?? close));
    else if (range) {
      const [from, to] = [Number(range[1]), Number(range[2])];
      const step = from <= to ? 1 : -1;
      alts = Array.from({ length: Math.abs(to - from) + 1 }, (_, k) => [String(from + k * step)]);
    } else continue;
    const words = alts.flatMap((alt) =>
      braces(join([...items.slice(0, open), ...alt, ...items.slice(close + 1)])),
    );
    if (words.length > 1000) throw new Unsupported('a brace expansion this long');
    return words;
  }
  return [word];
}

class Parser {
  private tok: Token;
  constructor(private readonly lx: Lexer) {
    this.tok = lx.next();
  }

  /** Read through a method, so TypeScript doesn't keep an old narrowing of `tok` across calls. */
  private peek(): Token {
    return this.tok;
  }

  private advance(): Token {
    const t = this.tok;
    this.tok = this.lx.next();
    return t;
  }

  private fail(): never {
    const t = this.tok;
    if (t.k === 'op' && (t.v === '&' || t.v === '(' || t.v === ')')) {
      throw new Unsupported(t.v === '&' ? 'background jobs' : 'subshells');
    }
    throw new SyntaxError(t.k === 'op' ? t.v : t.k === 'word' ? 'word' : 'newline');
  }

  script(): Script {
    const out: Script = [];
    for (;;) {
      while (this.tok.k === 'nl') this.advance();
      if (this.tok.k === 'eof') return out;
      out.push(this.andOr());
      const t = this.peek();
      if (t.k === 'op' && t.v === ';') this.advance();
      else if (t.k !== 'nl' && t.k !== 'eof') this.fail();
    }
  }

  private andOr(): AndOr {
    const node: AndOr = { first: this.pipeline(), rest: [] };
    for (;;) {
      const t = this.tok;
      if (t.k !== 'op' || (t.v !== '&&' && t.v !== '||')) return node;
      this.advance();
      this.skipNewlines();
      node.rest.push({ op: t.v, pipeline: this.pipeline() });
    }
  }

  private pipeline(): Pipeline {
    const cmds = [this.command()];
    while (this.tok.k === 'op' && this.tok.v === '|') {
      this.advance();
      this.skipNewlines();
      cmds.push(this.command());
    }
    return cmds;
  }

  /** After `|`, `&&` or `||`, bash keeps reading on the next line. */
  private skipNewlines(): void {
    while (this.tok.k === 'nl') this.advance();
    if (this.tok.k === 'eof') throw new Incomplete();
  }

  private command(): Command {
    const cmd: Command = { assigns: [], words: [], redirects: [] };
    for (;;) {
      const t = this.tok;
      if (t.k === 'word') {
        this.advance();
        const first = t.w[0];
        const m =
          first?.t === 'lit' && !first.q ? /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(first.v) : null;
        if (m && !cmd.words.length) {
          const rest = first!.t === 'lit' ? first!.v.slice(m[0].length) : '';
          const value: Word = rest
            ? [{ t: 'lit', v: rest, q: false }, ...t.w.slice(1)]
            : t.w.slice(1);
          cmd.assigns.push({ name: m[1]!, value });
        } else {
          if (!cmd.words.length && t.w.length === 1 && first?.t === 'lit' && !first.q) {
            const what = Object.hasOwn(RESERVED, first.v) ? RESERVED[first.v] : undefined;
            if (what) throw new Unsupported(what);
          }
          cmd.words.push(...braces(t.w));
        }
      } else if (t.k === 'op' && /^(\d+|<|>|>>|>&|<<-?|&>>?)$/.test(t.v)) {
        this.redirect(cmd);
      } else break;
    }
    if (!cmd.words.length && !cmd.assigns.length && !cmd.redirects.length) this.fail();
    return cmd;
  }

  private redirect(cmd: Command): void {
    let t = this.advance() as { k: 'op'; v: string };
    let fd: number | null = null;
    if (/^\d+$/.test(t.v)) {
      fd = Number(t.v);
      t = this.advance() as { k: 'op'; v: string };
    }
    const target = this.tok;
    if (target.k !== 'word') this.fail();
    const w = target.w;
    if (t.v.startsWith('<<')) {
      const r: Redirect = { fd: fd ?? 0, op: '<<', target: [] };
      const delim = w.map((p) => (p.t === 'lit' ? p.v : source(p))).join('');
      // Registered before reading on, so the next newline knows a body follows.
      this.lx.heredocs.push({
        redirect: r,
        delim,
        strip: t.v === '<<-',
        expand: w.every((p) => p.t !== 'lit' || !p.q),
      });
      cmd.redirects.push(r);
      this.advance();
      return;
    }
    this.advance();
    if (t.v === '&>' || t.v === '&>>') {
      cmd.redirects.push({ fd: 1, op: t.v === '&>' ? '>' : '>>', target: w });
      cmd.redirects.push({ fd: 2, op: '>&', target: [{ t: 'lit', v: '1', q: false }] });
    } else {
      const op = t.v as Redirect['op'];
      cmd.redirects.push({ fd: fd ?? (op === '<' ? 0 : 1), op, target: w });
    }
  }
}

export function parse(src: string): ParseResult {
  try {
    return { kind: 'ok', script: new Parser(new Lexer(src)).script() };
  } catch (e) {
    if (e instanceof Incomplete) return { kind: 'incomplete', open: e.open };
    if (e instanceof SyntaxError) return { kind: 'error', token: e.token };
    if (e instanceof Unsupported) return { kind: 'unsupported', what: e.what };
    throw e;
  }
}
