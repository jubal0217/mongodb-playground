import { answer } from './commands';
import { setFileClock, setProcFiles } from './fs';
import { procFile } from './commands/settings';
import { assignShellPid } from './machine';
import { LOGIN_USER } from './image';
import { parse } from './shell/parse';
import { loadHistory, saveHistory } from './shell/history';
import type { Ctl, Io, Line, Note, Session } from './shell/run';
import { Screen, appendTo, bash, makeCall, runRest, runScript, wantsTerminal } from './shell/run';
import type { Playground } from './playground';
import { clonePlayground, currentHost, loginShell } from './playground';
import { now } from './time';
import { mongoshInput, mongoshPrompt } from './mongosh/repl';
import { settle } from './replset/set';
import type { Server } from './playground';

export interface ExecResult {
  playground: Playground;
  output: Line[];
  /** The last line has no newline yet, so the next prompt goes on the same line. */
  partial: boolean;
  notes: Note[];
  /** `clear` ran: the terminal empties its screen before showing `output`. */
  clear: boolean;
  /** The next line typed is a password: the terminal doesn't show it. */
  secret: boolean;
}

/** Lab seconds per command typed, when the caller passes no real time. Tests rely on this. */
export const SECONDS_PER_COMMAND = 7;
const ANSWER_SECONDS = 2;

/**
 * Runs one line of input. The playground passed in is never changed.
 *
 * `now` is the real time the learner pressed Enter, in seconds since 1970 (UTC). With it the lab
 * clock follows real time: it moves to `now`, unless commands that take time (a download, a
 * connection that times out) have already moved it further. Without it the clock steps by fixed
 * amounts, so the same input always gives the same output.
 */
export function exec(prev: Playground, input: string, now?: number): ExecResult {
  const playground = clonePlayground(prev);
  if (now !== undefined) {
    playground.clock = Math.max(playground.clock, Math.floor(now) - playground.start);
  }
  // Replica sets catch up with the clock before the line runs, so what it prints is as of now.
  const tick = (step: number) => {
    if (now !== undefined) return;
    playground.clock += step;
    settle(playground, (playground.start + playground.clock) * 1000);
  };
  setFileClock(() => playground.start + playground.clock);
  setProcFiles((h, path) => procFile(playground, h, path));
  settle(playground, (playground.start + playground.clock) * 1000);
  const host = currentHost(playground);
  const screen = new Screen();
  const s: Session = { playground, host, screen, notes: [], cleared: false, depth: 0 };
  const done = (): ExecResult => ({
    playground: settled(playground),
    output: screen.lines,
    partial: screen.open,
    notes: s.notes,
    clear: s.cleared,
    secret: playground.ask?.kind === 'password' || playground.ask?.kind === 'polkit',
  });
  const ctl: Ctl = { exit: false, code: 0, terminal: true };
  const io: Io = {
    stdin: '',
    out: (t) => screen.write(t, 'out'),
    err: (t) => screen.write(t, 'err'),
    tty: true,
  };

  if (host.mongosh && !playground.ask) {
    // Every Enter takes the lab clock on, a bare one too: mongosh prints an empty line for it.
    tick(SECONDS_PER_COMMAND);
    const status = mongoshInput(s, host as Server, input);
    if (status !== null) {
      host.mongosh = undefined;
      host.shell.status = status;
      return finish(s, ctl, io, done);
    }
    return done();
  }
  if (playground.ask) {
    const { ask, askOutput: to } = playground;
    playground.ask = null;
    delete playground.askOutput;
    tick(ANSWER_SECONDS);
    const file = (path?: string) => path && appendTo(host, path, host.shell.user);
    const sinks = { ...io, out: file(to?.out) || io.out, err: file(to?.err) || io.err };
    host.shell.status = answer(makeCall(s, [], sinks, ctl), ask, input);
    // The next question of the same command has the same redirects.
    if (ctl.ask && to) ctl.ask.output = to;
    return finish(s, ctl, io, done);
  }
  if (!playground.pending && !input.trim()) return done();
  const src = playground.pending ? [...playground.pending, input].join('\n') : input;
  const r = parse(src);
  if (r.kind === 'incomplete') {
    playground.pending = src.split('\n');
    return done();
  }
  playground.pending = null;
  // On the laptop, a line that waited for an ssh session is over once another line is typed.
  delete host.shell.rest;
  tick(SECONDS_PER_COMMAND);
  // RHEL's /etc/profile sets HISTCONTROL=ignoredups.
  if (host.shell.history[host.shell.history.length - 1] !== src) host.shell.history.push(src);

  if (r.kind === 'error') {
    screen.write(`${bash(s)}: syntax error near unexpected token \`${r.token}'\n`, 'err');
    host.shell.status = 2;
    return done();
  }
  if (r.kind === 'unsupported') {
    screen.write(`(the lab doesn't run ${r.what})\n`, 'info');
    return done();
  }
  runScript(s, r.script, io, ctl);
  return finish(s, ctl, io, done);
}

/** What the line typed leads to once it has run. */
function finish(s: Session, ctl: Ctl, io: Io, done: () => ExecResult): ExecResult {
  const { playground } = s;
  for (;;) {
    const host = s.host;
    if (wantsTerminal(ctl)) {
      if (ctl.rest) host.shell.rest = ctl.rest;
      handOver(s, ctl, io);
      return done();
    }
    const left = playground.at;
    if (ctl.exit) {
      saveHistory(host, host.shell);
      if (!ctl.quiet) io.out(host.shell.login ? 'logout\n' : 'exit\n');
      if (host.outer.length) {
        host.shell = host.outer.pop()!;
      } else if (left !== null) {
        io.out(`Connection to ${playground.servers[left]!.ip} closed.\n`);
        playground.at = null;
        s.host = playground.laptop;
      }
      s.host.shell.status = ctl.code;
    }
    // The shell the learner is back in goes on with the rest of the line it stopped at.
    const shell = s.host.shell;
    if (!shell.rest) return done();
    if (shell.rest.server !== undefined && shell.rest.server !== left) return done();
    const rest = shell.rest;
    delete shell.rest;
    ctl = { exit: false, code: 0, terminal: true };
    runRest(s, rest, shell.status, io, ctl);
  }
}

/** Gives the terminal to a question, mongosh, a new shell or an ssh login. */
function handOver(s: Session, ctl: Ctl, io: Io): void {
  const { playground, host } = s;
  if (ctl.ask) {
    const { ask, prompt, output } = ctl.ask;
    playground.ask = ask;
    if (output) playground.askOutput = output;
    // dnf asks on standard output, coreutils on standard error, ssh and su on the terminal.
    const to =
      ask.kind === 'dnf'
        ? output?.out
        : ask.kind === 'rm' || ask.kind === 'overwrite'
          ? output?.err
          : undefined;
    if (to) {
      appendTo(host, to, host.shell.user)(prompt);
      s.notes.push({
        kind: 'mistake',
        text: `The command is waiting for an answer, but its question went to ${to} with the rest of its output: ${prompt.trim()}`,
      });
    } else io.out(prompt);
  } else if (ctl.mongosh) {
    host.mongosh = ctl.mongosh;
  } else if (ctl.enter) {
    loadHistory(host, ctl.enter);
    host.outer.push(host.shell);
    host.shell = ctl.enter;
    if (playground.at !== null) assignShellPid(host as Server, host.shell, false);
  } else {
    const server = playground.servers[ctl.login!]!;
    // A terminal still open there closes, and its shells save their history.
    for (const sh of [server.shell, ...[...server.outer].reverse()]) saveHistory(server, sh);
    server.shell = loginShell(LOGIN_USER, `/home/${LOGIN_USER}`);
    loadHistory(server, server.shell);
    server.outer = [];
    server.mongosh = undefined;
    if (host.shell.rest) host.shell.rest.server = ctl.login;
    server.lastLogin = now(playground);
    assignShellPid(server, server.shell, true);
    playground.at = ctl.login!;
  }
}

/** Bash's PS1 on RHEL, `[\u@\h \W]\$ `, PS2 while a command is unfinished, or nothing while a question waits. */
export function prompt(playground: Playground): string {
  if (playground.ask) return '';
  const host = currentHost(playground);
  if (host.mongosh) return mongoshPrompt(playground, host.mongosh);
  if (playground.pending) return '> ';
  const sh = host.shell;
  if (playground.at === null) return `you@laptop:${sh.cwd === sh.home ? '~' : sh.cwd}$ `;
  const dir =
    sh.cwd === sh.home ? '~' : sh.cwd === '/' ? '/' : sh.cwd.slice(sh.cwd.lastIndexOf('/') + 1);
  return `[${sh.user}@${host.hostname.split('.')[0]} ${dir}]${sh.user === 'root' ? '#' : '$'} `;
}

/** Replica sets moved on while the command ran: elections and syncs up to the new time. */
function settled(playground: Playground): Playground {
  settle(playground, now(playground) * 1000);
  return playground;
}
