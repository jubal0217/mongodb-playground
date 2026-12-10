import { BOOL_OPTIONS, INT_OPTIONS, OPTIONS } from './options';

/**
 * Reads /etc/mongod.conf the way mongod 9.0.9 does: yaml-cpp parses the YAML, then mongod
 * checks each option. Only block-style YAML, the style of the shipped file, is handled in full.
 * Every error text here was produced by the real mongod on a test file (see the transcript
 * tests and fixtures/reference/mongod-9.0.9).
 */

type Node =
  | { kind: 'map'; entries: [string, Node][] }
  | { kind: 'list' }
  | { kind: 'scalar'; text: string }
  | { kind: 'null' };

interface Ln {
  /** 1-based line number. */
  no: number;
  /** Leading spaces. */
  indent: number;
  /** A tab follows the leading spaces: YAML can't indent with it. */
  tab: boolean;
  /** The text after the indent, without the comment and trailing blanks. */
  text: string;
}

export class YamlError {
  constructor(
    readonly line: number,
    readonly column: number,
    readonly msg: string,
  ) {}
  toString(): string {
    return `yaml-cpp: error at line ${this.line}, column ${this.column}: ${this.msg}`;
  }
}

/** Where a comment starts: `#` at the start or after a blank, outside quotes. */
function stripComment(s: string): string {
  let quote = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '#' && (i === 0 || s[i - 1] === ' ' || s[i - 1] === '\t')) return s.slice(0, i);
  }
  return s;
}

function lines(src: string): Ln[] {
  const out: Ln[] = [];
  src.split('\n').forEach((raw, k) => {
    const line = raw.replace(/\r$/, '');
    const indent = line.length - line.replace(/^ +/, '').length;
    let rest = line.slice(indent);
    const tab = rest.startsWith('\t');
    rest = stripComment(rest.replace(/^\t+/, '')).replace(/[ \t]+$/, '');
    if (!rest || rest === '---' || rest === '...') return;
    out.push({
      no: k + 1,
      indent: indent + (tab ? line.slice(indent).search(/[^\t]/) : 0),
      tab,
      text: rest,
    });
  });
  return out;
}

/** The `:` that makes a line a key: followed by a blank or the end of the line, outside quotes. */
function colonAt(s: string): number {
  let quote = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quote) {
      if (ch === quote) quote = '';
    } else if ((ch === '"' || ch === "'") && i === 0) quote = ch;
    else if (ch === ':' && (i === s.length - 1 || s[i + 1] === ' ' || s[i + 1] === '\t')) return i;
  }
  return -1;
}

const unquote = (s: string): string => {
  if (s.length >= 2 && (s[0] === '"' || s[0] === "'") && s[s.length - 1] === s[0]) {
    return s.slice(1, -1);
  }
  return s;
};

interface Frame {
  indent: number;
  entries: [string, Node][];
  /** The last key, while its value may still go on (a plain scalar, or nothing yet). */
  open: { key: string; plain: string | null } | null;
}

function close(f: Frame): void {
  if (!f.open) return;
  const value: Node =
    f.open.plain === null ? { kind: 'null' } : { kind: 'scalar', text: f.open.plain };
  f.entries.push([f.open.key, value]);
  f.open = null;
}

/** Parses block-style YAML into a map, or returns yaml-cpp's error for it. */
export function parseYaml(src: string): Node | YamlError {
  const ls = lines(src);
  if (!ls.length) return { kind: 'null' };
  const root: Frame = { indent: ls[0]!.indent, entries: [], open: null };
  const stack: Frame[] = [root];
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i]!;
    let top = stack[stack.length - 1]!;
    // More of a plain scalar that started on the line above.
    if (top.open?.plain != null && l.indent > top.indent) {
      const c = colonAt(l.text);
      if (c >= 0) return new YamlError(l.no, l.indent + c + 1, 'illegal map value');
      top.open.plain += ' ' + l.text;
      continue;
    }
    // The value of a key that has none yet: a nested map, a list, or a scalar.
    if (top.open && top.open.plain === null && (l.indent > top.indent || l.tab)) {
      const c = colonAt(l.text);
      if (l.tab) {
        if (c >= 0) return new YamlError(l.no, l.indent + c + 1, 'illegal map value');
        top.open.plain = l.text;
        continue;
      }
      if (l.text === '-' || l.text.startsWith('- ')) {
        while (ls[i + 1] && ls[i + 1]!.indent >= l.indent) i++;
        top.entries.push([top.open.key, { kind: 'list' }]);
        top.open = null;
        continue;
      }
      if (c < 0) {
        top.open.plain = l.text;
        continue;
      }
      const child: Frame = { indent: l.indent, entries: [], open: null };
      top.entries.push([top.open.key, { kind: 'map', entries: child.entries }]);
      top.open = null;
      stack.push(child);
      top = child;
    }
    while (l.indent < top.indent && stack.length > 1) {
      close(top);
      stack.pop();
      top = stack[stack.length - 1]!;
    }
    if (l.indent !== top.indent) return new YamlError(l.no, l.indent + 1, 'end of map not found');
    close(top);
    const c = colonAt(l.text);
    if (c < 0) {
      // A plain scalar where a key belongs. yaml-cpp reads on into the next line first.
      const next = ls[i + 1];
      if (next && next.indent > l.indent) {
        const nc = colonAt(next.text);
        if (nc >= 0) return new YamlError(next.no, next.indent + nc + 1, 'illegal map value');
      }
      return new YamlError(l.no, l.indent + 1, 'end of map not found');
    }
    const key = unquote(l.text.slice(0, c).trim());
    const value = l.text.slice(c + 1).trim();
    if (!value) top.open = { key, plain: null };
    else if (value.startsWith('[') || value.startsWith('-'))
      top.entries.push([key, { kind: 'list' }]);
    else if (value[0] === '"' || value[0] === "'") {
      top.entries.push([key, { kind: 'scalar', text: unquote(value) }]);
    } else top.open = { key, plain: value };
  }
  while (stack.length) close(stack.pop()!);
  return { kind: 'map', entries: root.entries };
}

/** The options mongod runs with, as dotted paths, in the order the file gives them. */
export type Options = Map<string, string>;

export type ConfigResult =
  | { ok: true; options: Options }
  /** What mongod prints on stderr before it exits with `exit`. */
  | { ok: false; stderr: string[]; exit: number };

const TRY = "try '/usr/bin/mongod --help' for more information";
const fail = (msg: string): ConfigResult => ({ ok: false, stderr: [msg, TRY], exit: 2 });

/** Parses and checks a config file's text. */
export function readConfig(text: string): ConfigResult {
  const tree = parseYaml(text);
  if (tree instanceof YamlError) return fail(`Error parsing YAML config file: ${tree.toString()}`);
  const options: Options = new Map();
  let error: string | null = null;
  const walk = (entries: [string, Node][], prefix: string) => {
    for (const [key, node] of entries) {
      if (error) return;
      const path = prefix + key;
      if (node.kind === 'map' && !path.startsWith('setParameter.')) {
        walk(node.entries, path + '.');
        continue;
      }
      if (!OPTIONS.has(path) && !path.startsWith('setParameter.')) {
        error = `Unrecognized option: ${path}`;
        return;
      }
      if (options.has(path)) {
        error = `Error parsing YAML config: duplicate key: ${path}`;
        return;
      }
      if (node.kind === 'list' || node.kind === 'map') {
        error = `Scalar option '${path}' must be a single value`;
        return;
      }
      const value = node.kind === 'null' ? '' : node.text;
      if (INT_OPTIONS.has(path)) {
        if (value === '') {
          error = `Error parsing option "${path}" as int: No digits`;
          return;
        }
        if (!/^[+-]?\d+$/.test(value)) {
          error = `Error parsing option "${path}" as int: Did not consume whole string.`;
          return;
        }
      }
      if (BOOL_OPTIONS.has(path) && value !== '' && value !== 'true' && value !== 'false') {
        error = `Expected boolean switch but found string: ${value} for option: ${path}`;
        return;
      }
      // A key with nothing after it reads as a switch that is on, as `mongod --outputConfig` shows.
      options.set(path, value === '' ? 'true' : value);
    }
  };
  if (tree.kind === 'map') walk(tree.entries, '');
  if (error) return fail(error);
  return { ok: true, options };
}
