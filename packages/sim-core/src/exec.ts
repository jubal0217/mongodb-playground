import { answerDnf } from './commands/dnf';
import { answerRm } from './commands/fileops';
import { answerPolkit } from './commands/systemctl';
import { answerHostKey } from './commands/ssh';
import { setFileClock, setProcFiles } from './fs';
import { procFile } from './commands/settings';
import { assignShellPid } from './machine';
import { LOGIN_USER } from './image';
import { parse } from './shell/parse';
import type { Ctl, Io, Line, Note, Session } from './shell/run';
import { Screen, bash, makeCall, runScript } from './shell/run';
import type { Ask, Playground } from './playground';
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

/**
 * Without a real time from the caller, the lab clock moves this much per command, for the time it
 * takes to read and type, and `ANSWER_SECONDS` per answer to a question. Tests rely on this.
 */
export const SECONDS_PER_COMMAND = 7;
const ANSWER_SECONDS = 2;

/**
 * Runs one line of input. The playground passed in is never changed.
 *
 * `now` is the real time the learner pressed Enter, in seconds since 1970 (UTC). With it the lab
 * clock follows real time: it moves to `now`, unless commands that take time (a download, a
 * sleep) have already moved it further. Without it the clock steps by fixed amounts, so the same
 * input always gives the same output.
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
  const ctl: Ctl = { exit: false, code: 0 };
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
    }
    return done();
  }
  if (playground.ask) {
    const ask = playground.ask;
    playground.ask = null;
    tick(ANSWER_SECONDS);
    host.shell.status = answer(makeCall(s, [], io, ctl), ask, input);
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

function answer(c: ReturnType<typeof makeCall>, ask: Ask, input: string): number {
  if (ask.kind === 'hostkey') return answerHostKey(c, ask, input);
  if (ask.kind === 'dnf') return answerDnf(c, ask, input);
  if (ask.kind === 'polkit') return answerPolkit(c, ask.verb, ask.unit);
  if (ask.kind === 'rm') return answerRm(c, ask, input);
  // A cloud image sets no passwords (root's is locked, cloud-user logs in by key), so none is right.
  // PAM waits about 2 seconds after a failure, then su about 1.
  c.s.playground.clock += 1;
  c.err('su: Authentication failure\n');
  if (ask.user === 'root')
    c.note('Root has no password on a cloud image. Use sudo -i, or sudo su -.', 'info');
  return 1;
}

/** What the line typed leads to once it has run: a question, a new shell, a login, a logout. */
function finish(s: Session, ctl: Ctl, io: Io, done: () => ExecResult): ExecResult {
  const { playground, host } = s;
  if (ctl.ask) {
    playground.ask = ctl.ask.ask;
    io.out(ctl.ask.prompt);
  } else if (ctl.mongosh) {
    host.mongosh = ctl.mongosh;
  } else if (ctl.enter) {
    host.outer.push(host.shell);
    host.shell = ctl.enter;
    if (playground.at !== null) assignShellPid(host as Server, host.shell, false);
  } else if (ctl.login !== undefined) {
    // sshd starts a login shell; bash reads back the history it saved at the last logout.
    const server = playground.servers[ctl.login]!;
    server.shell = {
      ...loginShell(LOGIN_USER, `/home/${LOGIN_USER}`),
      history: server.shell.history,
    };
    server.outer = [];
    server.lastLogin = now(playground);
    assignShellPid(server, server.shell, true);
    playground.at = ctl.login;
  } else if (ctl.exit && host.outer.length) {
    // Back to the shell that started this one, as when `sudo -i` returns.
    io.out(host.shell.login ? 'logout\n' : 'exit\n');
    host.shell = host.outer.pop()!;
    host.shell.status = ctl.code;
  } else if (ctl.exit && playground.at !== null) {
    // bash prints "logout" as the login shell ends, then OpenSSH reports the closed connection.
    io.out(`logout\nConnection to ${playground.servers[playground.at]!.ip} closed.\n`);
    playground.at = null;
    playground.laptop.shell.status = ctl.code;
  }
  return done();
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
