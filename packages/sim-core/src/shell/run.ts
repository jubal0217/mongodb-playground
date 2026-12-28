import { answer, dispatch } from '../commands';
import type { FsError } from '../fs';
import { readFile, resolvePath, writeFile } from '../fs';
import { glob, hasGlob } from '../glob';
import type { MongoshSession } from '../mongosh/repl';
import type { Ask, AskOutput, Host, Playground, Rest, ShellState } from '../playground';
import { findUser } from '../users';
import type { Command, Pipeline, Script, Word } from './parse';
import { parse, source } from './parse';

export type LineKind = 'out' | 'err' | 'info';
export interface Line {
  text: string;
  kind: LineKind;
  /** The lab clock when it was printed. The wait after a line is a command taking its time. */
  at: number;
}

/** A note shown outside the terminal: a mistake the learner made, or a tip (`info`). */
export interface Note {
  text: string;
  kind: 'mistake' | 'info';
}

/** What the learner sees, line by line. The last line stays open until a newline ends it. */
export class Screen {
  lines: Line[] = [];
  open = false;
  constructor(readonly clock: () => number) {}

  write(text: string, kind: LineKind): void {
    const parts = text.split('\n');
    parts.forEach((p, k) => {
      const last = k === parts.length - 1;
      if (last && p === '') return;
      const prev = this.lines[this.lines.length - 1];
      if (k === 0 && this.open && prev) prev.text += p;
      else this.lines.push({ text: p, kind, at: this.clock() });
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
  /** How deep in `$(...)`, `ssh host cmd` and ExecStart= scripts; `$(...)` stops at MAX_DEPTH. */
  depth: number;
  /** Running a command string handed to `bash -c`, as ssh does for `ssh host cmd`. */
  inline?: boolean;
  /** With `inline`, what bash calls itself in messages when it isn't `bash`. */
  shellName?: string;
  /** The command that ran last, for a redirect's write error. */
  ran?: { name: string; builtin: boolean };
  /** For ps, pgrep and top: each stage's words (literal parts only) and which stage runs now. */
  pipe?: { stages: string[][]; index: number };
}

export type Sink = (text: string) => void;
export interface Io {
  stdin: string;
  /** Standard input is a pipe, a file or a heredoc, not the terminal. */
  piped?: boolean;
  out: Sink;
  err: Sink;
  /** Standard output is the terminal, not a pipe or a file: ls prints columns, ps cuts lines. */
  tty?: boolean;
}

export { COLUMNS } from '../term';

/**
 * What a command asks of the top level: to exit, or to hand the terminal to a new shell, ssh,
 * mongosh or a question. A pipe stage or `$(...)` gets a fresh one, so `exit` there ends only that
 * stage or substitution.
 */
export interface Ctl {
  exit: boolean;
  code: number;
  /** `logout` ends a login shell without printing its name, as `exit` does. */
  quiet?: boolean;
  /** The rest of the line is dropped, and the shell goes on. */
  drop?: boolean;
  /** Whether the terminal can be handed over: only for the line typed, not in a pipe or `$(...)`. */
  terminal?: boolean;
  enter?: ShellState;
  /** ssh logged in to this server: the learner types there next. */
  login?: number;
  /** The server went down under the login: the terminal is back on the laptop. */
  closed?: boolean;
  /** A question to put to the learner (ssh's host key check, a password). */
  ask?: { ask: Ask; prompt: string; output?: AskOutput };
  mongosh?: MongoshSession;
  /** What is left of the line when it stops for one of these. */
  rest?: Rest;
}

/** Whether a command wants the terminal for a new shell, ssh, mongosh or a question. */
export const wantsTerminal = (ctl: Ctl): boolean =>
  ctl.enter !== undefined ||
  ctl.closed !== undefined ||
  ctl.login !== undefined ||
  ctl.ask !== undefined ||
  ctl.mongosh !== undefined;

export interface Call {
  s: Session;
  argv: string[];
  stdin: string;
  /** Standard input is the terminal: rm and mv then ask about files the user can't write. */
  stdinTty: boolean;
  /** Who the command runs as: the shell's user, or another one under sudo. */
  user: string;
  tty: boolean;
  ctl: Ctl;
  /** Variables set in front of the command, for it alone. */
  env?: Record<string, string>;
  out: Sink;
  err: Sink;
  /** A dim line from the lab itself, not from the real tool. */
  info(text: string): void;
  note(text: string, kind?: Note['kind']): void;
}
export type Cmd = (c: Call) => number;

const MAX_DEPTH = 8;

/**
 * What starts the shell's error messages: `-bash` for a login shell, else `bash`, or
 * `bash: line 1` for a `bash -c` string.
 */
export const bash = (s: Session): string =>
  s.inline ? `${s.shellName ?? 'bash'}: line 1` : s.host.shell.login ? '-bash' : 'bash';
/** `$0`. sudo -s starts bash by its path; the messages leave the path out. */
const argv0 = (s: Session): string =>
  s.inline ? 'bash' : s.host.shell.login ? '-bash' : (s.host.shell.arg0 ?? 'bash');

export function runScript(s: Session, script: Script, io: Io, ctl: Ctl): number {
  return runRest(s, { list: [], script }, s.host.shell.status, io, ctl);
}

/**
 * Runs what is left of a line, after a command that ended with `status`. When a command exits or
 * takes the terminal it stops there, with what is still left in `ctl.rest`.
 */
export function runRest(s: Session, rest: Rest, status: number, io: Io, ctl: Ctl): number {
  let { list, script } = rest;
  for (;;) {
    let next: Pipeline | undefined;
    if (list.length) {
      const { op, pipeline } = list[0]!;
      list = list.slice(1);
      if ((op === '&&') !== (status === 0)) continue;
      next = pipeline;
    } else {
      if (!script.length) return status;
      next = script[0]!.first;
      list = script[0]!.rest;
      script = script.slice(1);
    }
    status = runPipeline(s, next, io, ctl);
    if (ctl.drop) return status;
    if (ctl.exit || wantsTerminal(ctl)) {
      if (list.length || script.length) ctl.rest = { list, script };
      return status;
    }
  }
}

function runPipeline(s: Session, cmds: Pipeline, io: Io, ctl: Ctl): number {
  let status: number;
  const stages = cmds.map((cmd) =>
    cmd.words.map((w) => w.map((p) => ('v' in p ? p.v : '')).join('')),
  );
  s.pipe = { stages, index: 0 };
  if (cmds.length === 1) status = runCommand(s, cmds[0]!, io, ctl);
  else {
    // Each stage runs in a subshell: `cd` or `exit` in one doesn't reach the outer shell.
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
          { stdin, piped: k > 0 || io.piped, out, err: io.err, tty: last && io.tty },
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
  let piped = io.piped ?? false;
  const fds = new Map<number, Sink>([
    [1, io.out],
    [2, io.err],
  ]);
  const user = s.host.shell.user;
  const failed: FsError[] = [];
  /** The files that sinks write to, in case the command ends in a question. */
  const files = new Map<Sink, string>();
  let tty = io.tty;
  for (const r of cmd.redirects) {
    const names = r.op === '<<' ? [expandString(s, r.target, io)] : expandFields(s, r.target, io);
    if (names.length !== 1) {
      const typed = r.target.map((p) => (p.t === 'lit' ? p.v : source(p))).join('');
      io.err(`${bash(s)}: ${typed}: ambiguous redirect\n`);
      return 1;
    }
    const target = names[0]!;
    if (r.op === '<<') {
      stdin = target;
      piped = true;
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
      piped = true;
      continue;
    }
    // The shell opens the file before the command runs, as the shell's own user.
    const e = writeFile(s.host, path, '', r.op === '>>', user);
    if (e) {
      io.err(`${bash(s)}: ${target}: ${e}\n`);
      if (e === 'Permission denied') redirectNote(s, argv, target, r.op === '>>');
      return 1;
    }
    const sink = appendTo(s.host, path, user, (x) => failed.push(x));
    fds.set(r.fd, sink);
    files.set(sink, path);
    if (r.fd === 1) tty = false;
  }

  if (!argv.length) {
    const { shell } = s.host;
    for (const [name, value] of assigns) {
      if (!Object.hasOwn(shell.vars, name)) (shell.unexported ??= []).push(name);
      shell.vars[name] = value;
    }
    // `x=$(cmd)` ends with cmd's status.
    const ran = cmd.assigns.some((a) => a.value.some((p) => p.t === 'sub'));
    return ran ? s.host.shell.status : 0;
  }
  const aliased = rootAlias(s, cmd);
  if (aliased) argv.splice(1, 0, '-i');
  const [out, err] = [fds.get(1)!, fds.get(2)!];
  const call = makeCall(s, argv, { stdin, piped, out, err, tty }, ctl);
  if (assigns.length) call.env = Object.fromEntries(assigns);
  let status = dispatch(call, 'shell');
  if (ctl.ask && (files.has(out) || files.has(err)))
    ctl.ask.output = { out: files.get(out), err: files.get(err) };
  if (failed.length) status = writeError(call, failed[0]!);
  if (piped) status = answerFromPipe(call, status);
  if (!ctl.terminal && wantsTerminal(ctl)) {
    ctl.ask = ctl.enter = ctl.login = ctl.mongosh = undefined;
    call.info(
      '(the lab asks questions and opens shells only for a command typed on its own, not in a pipe, $(...) or ssh HOST COMMAND)',
    );
    status = 1;
  }
  if (aliased && ctl.ask) {
    call.note(
      `RHEL's /root/.bashrc makes ${argv[0]} an alias for ${argv[0]} -i, so in a root shell it asks first. ${argv[0] === 'cp' ? '\\cp' : `${argv[0]} -f`} doesn't ask.`,
      'info',
    );
  }
  return status;
}

/** Whether root's shell turns this command into its -i form, as the aliases in ~/.bashrc do. */
function rootAlias(s: Session, cmd: Command): boolean {
  const [first, ...more] = cmd.words[0]!;
  // A quoted word (\rm) isn't an alias.
  return (
    s.host.shell.user === 'root' &&
    !s.inline &&
    !more.length &&
    first?.t === 'lit' &&
    !first.q &&
    /^(rm|cp|mv)$/.test(first.v)
  );
}

/** A sink that appends to a file. */
export const appendTo =
  (host: Host, path: string, user: string, failed: (e: FsError) => void = () => {}): Sink =>
  (text) => {
    const e = writeFile(host, path, text, true, user);
    if (e) failed(e);
  };

/** dnf, rm, cp and mv read the answers to their questions from a pipe or file, a line each. */
function answerFromPipe(c: Call, status: number): number {
  const lines = c.stdin.split('\n');
  while (c.ctl.ask && /^(dnf|rm|overwrite)$/.test(c.ctl.ask.ask.kind)) {
    const { ask, prompt } = c.ctl.ask;
    c.ctl.ask = undefined;
    (ask.kind === 'dnf' ? c.out : c.err)(prompt);
    status = answer(c, ask, lines.shift() ?? '');
  }
  return status;
}

/** A redirect the kernel refused, as when a setting under /proc or /sys gets a wrong value. */
function writeError(c: Call, e: FsError): number {
  const { name, builtin } = c.s.ran!;
  if (name === 'sed') {
    c.err(`sed: couldn't flush stdout: ${e}\n`);
    return 4;
  }
  c.err(`${builtin ? `${bash(c.s)}: ` : ''}${name}: write error: ${e}\n`);
  return name === 'grep' || name === 'ls' ? 2 : 1;
}

export function makeCall(s: Session, argv: string[], io: Io, ctl: Ctl): Call {
  return {
    s,
    argv,
    stdin: io.stdin,
    stdinTty: !io.piped && !s.inline,
    user: s.host.shell.user,
    tty: io.tty ?? false,
    ctl,
    out: io.out,
    err: io.err,
    info: (text) => s.screen.write(text + '\n', 'info'),
    note: (text, kind = 'mistake') => void s.notes.push({ text, kind }),
  };
}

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
      return sh.vars.HOSTNAME ?? s.host.hostname;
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
  if (r.kind === 'unsupported') s.screen.write(`(the lab doesn't run ${r.what})\n`, 'info');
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
  if (p.t === 'tilde')
    return p.user === undefined ? s.host.shell.home : (findUser(s.host, p.user)?.home ?? source(p));
  return p.t === 'var' ? varValue(s, p.name) : substitute(s, p.src, io);
}

/**
 * Expands a word into fields: unquoted `$x` and `$(...)` split on whitespace, quotes keep empty
 * strings. A field with `*`, `?` or `[` typed outside quotes becomes the paths it matches, if any.
 */
function expandFields(s: Session, word: Word, io: Io): string[] {
  const fields: [string, string | null][] = [];
  let cur = '';
  let pat = '';
  let has = false;
  let globbing = false;
  const quote = (v: string) => v.replace(/[*?[\]\\!^-]/g, '\\$&');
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
