import { dispatch } from '../commands';
import { readFile, resolvePath, writeFile } from '../fs';
import { glob, hasGlob } from '../glob';
import type { MongoshSession } from '../mongosh/repl';
import type { Ask, Host, Playground, ShellState } from '../playground';
import type { AndOr, Command, Pipeline, Script, Word } from './parse';
import { parse } from './parse';

export type LineKind = 'out' | 'err' | 'info';
export interface Line {
  text: string;
  kind: LineKind;
}

/** A note shown beside the terminal, outside it: what went wrong and what the docs do. */
export interface Note {
  text: string;
  kind: 'mistake' | 'info';
}

/** What the learner sees, line by line. The last line stays open until a newline ends it. */
export class Screen {
  lines: Line[] = [];
  open = false;

  write(text: string, kind: LineKind): void {
    const parts = text.split('\n');
    parts.forEach((p, k) => {
      const last = k === parts.length - 1;
      if (last && p === '') return;
      const prev = this.lines[this.lines.length - 1];
      if (k === 0 && this.open && prev) prev.text += p;
      else this.lines.push({ text: p, kind });
    });
    if (text) this.open = parts[parts.length - 1] !== '';
  }
}

export interface Session {
  playground: Playground;
  host: Host;
  screen: Screen;
  notes: Note[];
  cleared: boolean;
  /** How deep in `$(...)` we are. */
  depth: number;
  /** Running a command string handed to `bash -c`, as ssh does for `ssh host cmd`. */
  inline?: boolean;
  /** The pipeline running now: each stage's words as typed, and which stage this is (for ps). */
  pipe?: { stages: string[][]; index: number };
}

export type Sink = (text: string) => void;
export interface Io {
  stdin: string;
  out: Sink;
  err: Sink;
  /** Standard output is the terminal, not a pipe or a file: ls prints columns, ps cuts lines. */
  tty?: boolean;
}

/** The terminal's width. The lab's terminal is 80 columns, as the recordings were made. */
export const COLUMNS = 80;

/**
 * Set by `exit`, or by a command that starts a new interactive shell (`sudo -i`). Only the top
 * level acts on them; in a pipe stage or `$(...)` they just stop the rest.
 */
export interface Ctl {
  exit: boolean;
  code: number;
  enter?: ShellState;
  /** ssh logged in to this server: the learner types there next. */
  login?: number;
  /** A question to put to the learner (ssh's host key check, a password). */
  ask?: { ask: Ask; prompt: string };
  /** mongosh started: the learner types into it next. */
  mongosh?: MongoshSession;
}

/** Something that ends the line typed: the rest waits, as when a real program takes the terminal. */
const halted = (ctl: Ctl): boolean =>
  ctl.exit ||
  ctl.enter !== undefined ||
  ctl.login !== undefined ||
  ctl.ask !== undefined ||
  ctl.mongosh !== undefined;

/** What a command gets to work with. */
export interface Call {
  s: Session;
  argv: string[];
  stdin: string;
  /** Who the command runs as: the shell's user, or another one under sudo. */
  user: string;
  /** Standard output is the terminal. */
  tty: boolean;
  ctl: Ctl;
  out: Sink;
  err: Sink;
  /** A dim line from the lab itself, not from the real tool. */
  info(text: string): void;
  note(text: string, kind?: Note['kind']): void;
}
export type Cmd = (c: Call) => number;

const MAX_DEPTH = 8;

/** The shell's `$0`, which starts its error messages: `-bash` for a login shell, else `bash`. */
export const bash = (s: Session): string => (s.inline ? 'bash: line 1' : argv0(s));
const argv0 = (s: Session): string => (s.host.shell.login && !s.inline ? '-bash' : 'bash');

export function runScript(s: Session, script: Script, io: Io, ctl: Ctl): number {
  let status = s.host.shell.status;
  for (const node of script) {
    status = runAndOr(s, node, io, ctl);
    if (halted(ctl)) break;
  }
  return status;
}

function runAndOr(s: Session, node: AndOr, io: Io, ctl: Ctl): number {
  let status = runPipeline(s, node.first, io, ctl);
  for (const { op, pipeline } of node.rest) {
    if (halted(ctl)) break;
    if ((op === '&&') === (status === 0)) status = runPipeline(s, pipeline, io, ctl);
  }
  return status;
}

function runPipeline(s: Session, cmds: Pipeline, io: Io, ctl: Ctl): number {
  let status: number;
  const stages = cmds.map((cmd) =>
    cmd.words.map((w) => w.map((p) => ('v' in p ? p.v : '')).join('')),
  );
  s.pipe = { stages, index: 0 };
  if (cmds.length === 1) status = runCommand(s, cmds[0]!, io, ctl);
  else {
    // Each stage runs in a subshell: `cd` or `exit` in one doesn't reach the login shell.
    let stdin = io.stdin;
    status = 0;
    cmds.forEach((cmd, k) => {
      let buf = '';
      const last = k === cmds.length - 1;
      s.pipe = { stages, index: k };
      const out: Sink = last ? io.out : (t) => (buf += t);
      status = subshell(s, () =>
        runCommand(
          s,
          cmd,
          { stdin, out, err: io.err, tty: last && io.tty },
          { exit: false, code: 0 },
        ),
      );
      stdin = buf;
    });
  }
  s.host.shell.status = status;
  return status;
}

function subshell<T>(s: Session, fn: () => T): T {
  const sh = s.host.shell;
  const saved = { cwd: sh.cwd, oldCwd: sh.oldCwd, vars: { ...sh.vars } };
  try {
    return fn();
  } finally {
    Object.assign(sh, saved);
  }
}

function runCommand(s: Session, cmd: Command, io: Io, ctl: Ctl): number {
  const argv = cmd.words.flatMap((w) => expandFields(s, w, io));
  const assigns = cmd.assigns.map((a) => [a.name, expandString(s, a.value, io)] as const);

  let stdin = io.stdin;
  const fds = new Map<number, Sink>([
    [1, io.out],
    [2, io.err],
  ]);
  const user = s.host.shell.user;
  let tty = io.tty;
  for (const r of cmd.redirects) {
    const target = expandString(s, r.target, io);
    if (r.op === '<<') {
      stdin = target;
      continue;
    }
    if (r.op === '>&') {
      const src = fds.get(Number(target));
      if (!/^\d+$/.test(target) || !src) {
        io.err(`${bash(s)}: ${target}: Bad file descriptor\n`);
        return 1;
      }
      fds.set(r.fd, src);
      if (r.fd === 1) tty = src === io.out && io.tty;
      continue;
    }
    const path = resolvePath(s.host, target);
    if (r.op === '<') {
      const f = readFile(s.host, path, user);
      if ('error' in f) {
        io.err(`${bash(s)}: ${target}: ${f.error}\n`);
        return 1;
      }
      stdin = f.content;
      continue;
    }
    // The shell opens the file before the command runs, as the shell's own user.
    const e = writeFile(s.host, path, '', r.op === '>>', user);
    if (e) {
      io.err(`${bash(s)}: ${target}: ${e}\n`);
      if (e === 'Permission denied') redirectNote(s, argv, target, r.op === '>>');
      return 1;
    }
    fds.set(r.fd, (t) => void writeFile(s.host, path, t, true, user));
    if (r.fd === 1) tty = false;
  }

  if (!argv.length) {
    for (const [name, value] of assigns) s.host.shell.vars[name] = value;
    return 0;
  }
  return dispatch(
    makeCall(s, argv, { stdin, out: fds.get(1)!, err: fds.get(2)!, tty }, ctl),
    'shell',
  );
}

export function makeCall(s: Session, argv: string[], io: Io, ctl: Ctl): Call {
  return {
    s,
    argv,
    stdin: io.stdin,
    user: s.host.shell.user,
    tty: io.tty ?? false,
    ctl,
    out: io.out,
    err: io.err,
    info: (text) => s.screen.write(text + '\n', 'info'),
    note: (text, kind = 'mistake') => void s.notes.push({ text, kind }),
  };
}

/** The classic trap: `sudo echo x > /etc/file` runs echo as root, but the redirect is the shell's. */
function redirectNote(s: Session, argv: string[], target: string, append: boolean): void {
  const user = s.host.shell.user;
  const fix = `pipe into sudo tee instead: ... | sudo tee ${append ? '-a ' : ''}${target}`;
  s.notes.push({
    kind: 'mistake',
    text:
      argv[0] === 'sudo'
        ? `sudo runs ${argv[1] ?? 'the command'} as root, but your shell opens ${target} as ${user} before sudo starts. To write it as root, ${fix}`
        : `${user} can't write to ${target}. To write it as root, ${fix}`,
  });
}

function varValue(s: Session, name: string): string {
  const sh = s.host.shell;
  switch (name) {
    case '?':
      return String(sh.status);
    case '0':
      return argv0(s);
    case '#':
      return '0';
    case 'PWD':
      return sh.cwd;
    case 'OLDPWD':
      return sh.oldCwd;
    case 'HOSTNAME':
      return s.host.hostname;
    case '$':
      return String(sh.pid ?? 4242);
    default:
      return Object.hasOwn(sh.vars, name) ? sh.vars[name]! : '';
  }
}

function substitute(s: Session, src: string, io: Io): string {
  if (s.depth >= MAX_DEPTH) return '';
  const r = parse(src);
  if (r.kind === 'error')
    io.err(
      `${bash(s)}: command substitution: line 1: syntax error near unexpected token \`${r.token}'\n`,
    );
  if (r.kind !== 'ok') return '';
  let buf = '';
  const inner: Session = { ...s, depth: s.depth + 1 };
  subshell(s, () =>
    runScript(
      inner,
      r.script,
      { stdin: '', out: (t) => (buf += t), err: io.err },
      { exit: false, code: 0 },
    ),
  );
  return buf.replace(/\n+$/, '');
}

function partValue(s: Session, p: Word[number], io: Io): string {
  if (p.t === 'lit') return p.v;
  if (p.t === 'tilde') return s.host.shell.home;
  return p.t === 'var' ? varValue(s, p.name) : substitute(s, p.src, io);
}

/**
 * Expands a word into fields: unquoted `$x` and `$(...)` split on whitespace, quotes keep empty
 * strings. A field with an unquoted `*`, `?` or `[` becomes the paths it matches, if any.
 */
function expandFields(s: Session, word: Word, io: Io): string[] {
  const fields: [string, string | null][] = [];
  let cur = '';
  let pat = '';
  let has = false;
  let globbing = false;
  const quote = (v: string) => v.replace(/[*?[\\]/g, '\\$&');
  const push = () => {
    fields.push([cur, globbing ? pat : null]);
    cur = pat = '';
    has = globbing = false;
  };
  for (const p of word) {
    const v = partValue(s, p, io);
    if (p.t === 'lit' && !p.q) {
      cur += v;
      pat += v;
      globbing ||= /[*?[]/.test(v);
      has ||= v !== '';
      continue;
    }
    if (p.t === 'lit' || p.t === 'tilde' || p.q) {
      cur += v;
      pat += quote(v);
      has ||= p.t === 'tilde' || p.q || v !== '';
      continue;
    }
    v.split(/[ \t\n]+/).forEach((piece, k) => {
      if (k > 0 && has) push();
      if (piece) {
        cur += piece;
        pat += quote(piece);
        has = true;
      }
    });
  }
  if (has) push();
  const sh = s.host.shell;
  return fields.flatMap(([text, pattern]) => {
    if (pattern === null || !hasGlob(pattern)) return [text];
    const found = glob(s.host, pattern, sh.cwd, sh.user);
    return found.length ? found : [text];
  });
}

function expandString(s: Session, word: Word, io: Io): string {
  return word.map((p) => partValue(s, p, io)).join('');
}
