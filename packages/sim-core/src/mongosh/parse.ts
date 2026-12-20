/**
 * Reads what's typed at the mongosh prompt: the part of JavaScript a mongosh lesson uses (calls,
 * property access, object and array literals, variables, a little arithmetic). Input is parsed
 * into a tree and never run as code.
 *
 * Syntax errors carry Babel's messages and positions, as mongosh 2.14.3 prints them
 * (fixtures/reference/mongosh-2.14.3/syntax-and-open-session.txt). Input that stops in the middle
 * of an expression is "incomplete": mongosh shows its `|` prompt and waits for more.
 */

export type Node =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'id'; name: string; start: number; end: number }
  | { k: 'obj'; props: [string, Node][] }
  | { k: 'arr'; items: (Node | null)[] }
  | { k: 'member'; obj: Node; prop: string | Node; start: number; end: number; optional: boolean }
  | { k: 'call'; callee: Node; args: Node[]; start: number; end: number }
  | { k: 'new'; callee: Node; args: Node[] }
  | { k: 'unary'; op: string; arg: Node }
  | { k: 'bin'; op: string; l: Node; r: Node }
  | { k: 'cond'; test: Node; yes: Node; no: Node }
  | { k: 'assign'; op: string; target: Node; value: Node; start: number }
  | { k: 'update'; op: string; prefix: boolean; target: Node };

export type Stmt = { k: 'expr'; e: Node } | { k: 'decl'; names: [string, Node | null][] };

export type ParseResult =
  /** `src` is the text the positions refer to. */
  | { kind: 'ok'; stmts: Stmt[]; src: string }
  | { kind: 'incomplete' }
  | { kind: 'error'; message: string; pos: number }
  /** Valid JavaScript the lab doesn't run: functions, loops, and so on. */
  | { kind: 'unsupported'; what: string };

interface Tok {
  k: 'id' | 'num' | 'str' | 'tmpl' | 'punc' | 'eof';
  v: string;
  start: number;
  end: number;
  /** A line break comes before it. */
  nl: boolean;
  num?: number;
}

class Fail {
  constructor(
    public message: string,
    public pos: number,
  ) {}
}
class Incomplete {}
class Unsupported {
  constructor(public what: string) {}
}

const PUNCTUATORS = [
  '>>>=',
  '...',
  '===',
  '!==',
  '**=',
  '<<=',
  '>>=',
  '>>>',
  '&&=',
  '||=',
  '??=',
  '=>',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '??',
  '?.',
  '++',
  '--',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '|=',
  '^=',
  '**',
  '<<',
  '>>',
  '{',
  '}',
  '(',
  ')',
  '[',
  ']',
  ';',
  ',',
  '<',
  '>',
  '+',
  '-',
  '*',
  '/',
  '%',
  '&',
  '|',
  '^',
  '!',
  '~',
  '?',
  ':',
  '=',
  '.',
  '@',
  '#',
];

const ID_START = /[\p{L}$_]/u;
const ID_PART = /[\p{L}\p{N}$_‌‍]/u;

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  let nl = false;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === '\n' || ch === '\r' || ch === ' ' || ch === ' ') {
      nl = true;
      i++;
      continue;
    }
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (src.startsWith('//', i)) {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (src.startsWith('/*', i)) {
      const end = src.indexOf('*/', i + 2);
      if (end < 0) throw new Incomplete();
      if (src.slice(i, end).includes('\n')) nl = true;
      i = end + 2;
      continue;
    }
    const start = i;
    const push = (k: Tok['k'], v: string, extra: Partial<Tok> = {}) => {
      toks.push({ k, v, start, end: i, nl, ...extra });
      nl = false;
    };
    if (ID_START.test(ch) || ch === '\\') {
      while (i < src.length && ID_PART.test(src[i]!)) i++;
      if (i === start) throw new Fail(`Unexpected character '${ch}'.`, start);
      push('id', src.slice(start, i));
      continue;
    }
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(src[i + 1] ?? ''))) {
      const m =
        /^(?:0[xX][\da-fA-F]+|0[oO][0-7]+|0[bB][01]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(
          src.slice(i),
        )!;
      i += m[0].length;
      if (ID_START.test(src[i] ?? '')) throw new Fail('Identifier directly after number.', i);
      push('num', m[0], { num: Number(m[0]) });
      continue;
    }
    if (ch === '"' || ch === "'") {
      const v = readString(src, start, ch);
      i = v.end;
      push('str', v.text);
      continue;
    }
    if (ch === '`') {
      let j = i + 1;
      let text = '';
      for (; j < src.length && src[j] !== '`'; j++) {
        if (src[j] === '\\') {
          text += src[j + 1] ?? '';
          j++;
        } else if (src[j] === '$' && src[j + 1] === '{') {
          throw new Unsupported('template literals with ${...}');
        } else text += src[j];
      }
      if (j >= src.length) throw new Incomplete();
      i = j + 1;
      push('tmpl', text);
      continue;
    }
    const p = PUNCTUATORS.find((q) => src.startsWith(q, i));
    if (!p || p === '@' || p === '#') throw new Fail(`Unexpected character '${ch}'.`, start);
    i += p.length;
    push('punc', p);
  }
  toks.push({ k: 'eof', v: '', start: src.length, end: src.length, nl });
  return toks;
}

const ESCAPES: Record<string, string> = {
  n: '\n',
  t: '\t',
  r: '\r',
  b: '\b',
  f: '\f',
  v: '\v',
  '0': '\0',
};

function readString(src: string, start: number, quote: string): { text: string; end: number } {
  let text = '';
  let i = start + 1;
  for (;;) {
    if (i >= src.length || src[i] === '\n' || src[i] === '\r') {
      throw new Fail('Unterminated string constant.', start);
    }
    const ch = src[i]!;
    if (ch === quote) return { text, end: i + 1 };
    if (ch === '\\') {
      const e = src[i + 1] ?? '';
      if (e === '\n') i += 2;
      else if (e === 'x' && /^[\da-fA-F]{2}$/.test(src.slice(i + 2, i + 4))) {
        text += String.fromCharCode(parseInt(src.slice(i + 2, i + 4), 16));
        i += 4;
      } else if (e === 'u' && /^[\da-fA-F]{4}$/.test(src.slice(i + 2, i + 6))) {
        text += String.fromCharCode(parseInt(src.slice(i + 2, i + 6), 16));
        i += 6;
      } else if (e === 'u' && src[i + 2] === '{') {
        const close = src.indexOf('}', i);
        text += String.fromCodePoint(parseInt(src.slice(i + 3, close), 16));
        i = close + 1;
      } else {
        text += ESCAPES[e] ?? e;
        i += 2;
      }
      continue;
    }
    text += ch;
    i++;
  }
}

/** Statements and keywords the lab doesn't run, by the word that starts them. */
const UNSUPPORTED_WORDS = new Set([
  'function',
  'class',
  'if',
  'for',
  'while',
  'do',
  'switch',
  'try',
  'throw',
  'return',
  'async',
  'await',
  'import',
  'export',
  'with',
  'yield',
  'delete',
  'void',
  'typeof',
  'instanceof',
  'in',
  'break',
  'continue',
  'debugger',
  'this',
  'super',
]);

const PRECEDENCE: Record<string, number> = {
  '??': 1,
  '||': 2,
  '&&': 3,
  '|': 4,
  '^': 5,
  '&': 6,
  '==': 7,
  '!=': 7,
  '===': 7,
  '!==': 7,
  '<': 8,
  '>': 8,
  '<=': 8,
  '>=': 8,
  '<<': 9,
  '>>': 9,
  '>>>': 9,
  '+': 10,
  '-': 10,
  '*': 11,
  '/': 11,
  '%': 11,
  '**': 12,
};

const ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%=']);

class Parser {
  private p = 0;
  constructor(private toks: Tok[]) {}

  private get tok(): Tok {
    return this.toks[this.p]!;
  }
  private get last(): Tok {
    return this.toks[this.p - 1]!;
  }
  private is(v: string): boolean {
    return this.tok.k === 'punc' && this.tok.v === v;
  }
  private next(): Tok {
    return this.toks[this.p++]!;
  }
  /** A method, not a property test, so TypeScript doesn't narrow it across `this.p++`. */
  private atEof(): boolean {
    return this.toks[this.p]!.k === 'eof';
  }
  /** Needs a token here: at the end of the input that means "type more". */
  private unexpected(expected?: string): never {
    if (this.atEof()) throw new Incomplete();
    if (this.tok.k === 'id' && UNSUPPORTED_WORDS.has(this.tok.v)) throw new Unsupported(this.tok.v);
    throw new Fail(
      expected ? `Unexpected token, expected "${expected}"` : 'Unexpected token',
      this.tok.start,
    );
  }
  private expect(v: string): void {
    if (this.is(v)) this.p++;
    else this.unexpected(v);
  }

  program(): Stmt[] {
    const out: Stmt[] = [];
    while (!this.atEof()) {
      if (this.is(';')) {
        this.p++;
        continue;
      }
      out.push(this.statement());
      if (this.is(';')) this.p++;
      else if (!this.atEof() && !this.tok.nl) {
        throw new Fail('Missing semicolon.', this.last.end);
      }
    }
    return out;
  }

  private statement(): Stmt {
    const t = this.tok;
    if (t.k === 'id' && (t.v === 'var' || t.v === 'let' || t.v === 'const')) {
      this.p++;
      const names: [string, Node | null][] = [];
      do {
        if (this.tok.k !== 'id') this.unexpected();
        const name = this.next().v;
        let init: Node | null = null;
        if (this.is('=')) {
          this.p++;
          init = this.assignment();
        } else if (t.v === 'const') {
          if (this.atEof()) throw new Incomplete();
          throw new Fail('Missing initializer in const declaration.', this.last.end);
        }
        names.push([name, init]);
      } while (this.is(',') && this.next());
      return { k: 'decl', names };
    }
    if (t.k === 'id' && UNSUPPORTED_WORDS.has(t.v)) throw new Unsupported(t.v);
    return { k: 'expr', e: this.expression() };
  }

  private expression(): Node {
    return this.assignment();
  }

  private assignment(): Node {
    const start = this.tok.start;
    const left = this.conditional();
    if (this.tok.k === 'punc' && ASSIGN_OPS.has(this.tok.v)) {
      if (left.k !== 'id' && left.k !== 'member') {
        throw new Fail('Invalid left-hand side in assignment expression.', start);
      }
      const op = this.next().v;
      return { k: 'assign', op, target: left, value: this.assignment(), start };
    }
    if (this.is('=>')) throw new Unsupported('arrow functions');
    return left;
  }

  private conditional(): Node {
    const test = this.binary(0);
    if (!this.is('?')) return test;
    this.p++;
    const yes = this.assignment();
    this.expect(':');
    return { k: 'cond', test, yes, no: this.assignment() };
  }

  private binary(min: number): Node {
    let left = this.unary();
    for (;;) {
      const t = this.tok;
      const prec = t.k === 'punc' ? PRECEDENCE[t.v] : undefined;
      if (prec === undefined || prec <= min) return left;
      this.p++;
      const right = this.binary(t.v === '**' ? prec - 1 : prec);
      left = { k: 'bin', op: t.v, l: left, r: right };
    }
  }

  private unary(): Node {
    const t = this.tok;
    if (t.k === 'punc' && (t.v === '!' || t.v === '-' || t.v === '+' || t.v === '~')) {
      this.p++;
      return { k: 'unary', op: t.v, arg: this.unary() };
    }
    if (t.k === 'punc' && (t.v === '++' || t.v === '--')) {
      this.p++;
      const target = this.unary();
      if (target.k !== 'id' && target.k !== 'member') {
        throw new Fail('Invalid left-hand side in prefix operation.', t.start);
      }
      return { k: 'update', op: t.v, prefix: true, target };
    }
    const start = this.tok.start;
    const e = this.postfix();
    if ((this.is('++') || this.is('--')) && !this.tok.nl) {
      if (e.k !== 'id' && e.k !== 'member') {
        throw new Fail('Invalid left-hand side in postfix operation.', start);
      }
      return { k: 'update', op: this.next().v, prefix: false, target: e };
    }
    return e;
  }

  private postfix(): Node {
    const start = this.tok.start;
    let e: Node;
    if (this.tok.k === 'id' && this.tok.v === 'new') {
      this.p++;
      const callee = this.primary();
      let args: Node[] = [];
      if (this.is('(')) args = this.args();
      e = { k: 'new', callee, args };
    } else e = this.primary();
    for (;;) {
      if (this.is('.') || this.is('?.')) {
        const optional = this.next().v === '?.';
        if (optional && this.is('(')) throw new Unsupported('optional calls');
        if (optional && this.is('[')) {
          this.p++;
          const prop = this.expression();
          this.expect(']');
          e = { k: 'member', obj: e, prop, start, end: this.last.end, optional };
          continue;
        }
        if (this.tok.k !== 'id') this.unexpected();
        const prop = this.next().v;
        e = { k: 'member', obj: e, prop, start, end: this.last.end, optional };
      } else if (this.is('[')) {
        this.p++;
        const prop = this.expression();
        this.expect(']');
        e = { k: 'member', obj: e, prop, start, end: this.last.end, optional: false };
      } else if (this.is('(')) {
        const args = this.args();
        e = { k: 'call', callee: e, args, start, end: this.last.end };
      } else if (this.tok.k === 'tmpl') {
        throw new Unsupported('tagged templates');
      } else return e;
    }
  }

  private args(): Node[] {
    this.expect('(');
    const args: Node[] = [];
    let first = true;
    while (!this.is(')')) {
      if (!first) {
        this.expect(',');
        if (this.is(')')) break;
      }
      first = false;
      if (this.is(',')) throw new Fail("Unexpected token ','.", this.tok.end);
      if (this.is('...')) throw new Unsupported('spread arguments');
      args.push(this.assignment());
    }
    this.p++;
    return args;
  }

  private primary(): Node {
    const t = this.tok;
    switch (t.k) {
      case 'num':
        this.p++;
        return { k: 'num', v: t.num! };
      case 'str':
      case 'tmpl':
        this.p++;
        return { k: 'str', v: t.v };
      case 'id':
        if (UNSUPPORTED_WORDS.has(t.v)) throw new Unsupported(t.v);
        this.p++;
        return { k: 'id', name: t.v, start: t.start, end: t.end };
      case 'eof':
        throw new Incomplete();
      case 'punc':
        break;
    }
    if (t.v === '(') {
      this.p++;
      if (this.is(')')) {
        this.p++;
        if (this.is('=>')) throw new Unsupported('arrow functions');
        this.p--;
        this.unexpected();
      }
      const e = this.expression();
      if (this.is(',')) throw new Unsupported('comma expressions');
      this.expect(')');
      return e;
    }
    if (t.v === '[') return this.array();
    if (t.v === '{') return this.object();
    if (t.v === '/' || t.v === '/=') throw new Unsupported('regular expressions');
    return this.unexpected();
  }

  private array(): Node {
    this.expect('[');
    const items: (Node | null)[] = [];
    while (!this.is(']')) {
      if (this.is(',')) {
        this.p++;
        items.push(null);
        continue;
      }
      if (this.is('...')) throw new Unsupported('spread elements');
      items.push(this.assignment());
      if (this.is(']')) break;
      this.expect(',');
    }
    this.p++;
    return { k: 'arr', items };
  }

  private object(): Node {
    this.expect('{');
    const props: [string, Node][] = [];
    while (!this.is('}')) {
      const t = this.tok;
      let key: string;
      if (t.k === 'id' || t.k === 'str') key = t.v;
      else if (t.k === 'num') key = String(t.num);
      else if (t.k === 'punc' && t.v === '[') throw new Unsupported('computed keys');
      else if (t.k === 'punc' && t.v === '...') throw new Unsupported('object spread');
      else this.unexpected();
      this.p++;
      if (this.is(':')) {
        this.p++;
        props.push([key, this.assignment()]);
      } else if (t.k === 'id' && (this.is(',') || this.is('}'))) {
        props.push([key, { k: 'id', name: key, start: t.start, end: t.end }]);
      } else if (this.is('(')) {
        throw new Unsupported('methods');
      } else this.unexpected(':');
      if (this.is('}')) break;
      this.expect(',');
    }
    this.p++;
    return { k: 'obj', props };
  }
}

export function parseJs(src: string): ParseResult {
  try {
    const toks = tokenize(src);
    // Like Node's REPL, input that starts with `{` and ends with `}` is an object, not a block.
    const trimmed = src.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const wrapped = `(${src})`;
        return { kind: 'ok', stmts: new Parser(tokenize(wrapped)).program(), src: wrapped };
      } catch {
        // Not an object after all: read it as written.
      }
    }
    return { kind: 'ok', stmts: new Parser(toks).program(), src };
  } catch (e) {
    if (e instanceof Incomplete) return { kind: 'incomplete' };
    if (e instanceof Unsupported) return { kind: 'unsupported', what: e.what };
    if (e instanceof Fail) return { kind: 'error', message: e.message, pos: e.pos };
    throw e;
  }
}

/**
 * Babel's code frame without colours: two lines before the error, three after, the error line
 * marked with `>` and a caret under the column. The source ends with a line break, as mongosh
 * passes it, so a one-line input shows an empty line 2.
 */
export function codeFrame(src: string, pos: number): { line: number; col: number; text: string } {
  const lines = `${src}\n`.split('\n');
  const before = src.slice(0, pos);
  const line = before.split('\n').length;
  const col = pos - (before.lastIndexOf('\n') + 1);
  const first = Math.max(1, line - 2);
  const last = Math.min(lines.length, line + 3);
  const width = String(last).length;
  const out: string[] = [];
  for (let n = first; n <= last; n++) {
    const text = lines[n - 1]!;
    const gutter = ` ${String(n).padStart(width)} |`;
    out.push(`${n === line ? '>' : ' '}${gutter}${text ? ` ${text}` : ''}`);
    if (n === line) out.push(` ${gutter.replace(/\d/g, ' ')} ${' '.repeat(col)}^`);
  }
  return { line, col, text: out.join('\n') };
}
