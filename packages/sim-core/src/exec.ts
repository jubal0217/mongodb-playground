import { answer } from './commands';
import { LAPTOP_EXIT } from './commands/builtins';
import { setFileClock, setProcFiles } from './fs';
import { procFile } from './commands/settings';
import { assignShellPid } from './machine';
import { LOGIN_USER } from './image';
import type { ParseResult } from './shell/parse';
import { parse } from './shell/parse';
import { expandHistory, loadHistory, saveHistory } from './shell/history';
import type { Ctl, Io, Line, Note, Session } from './shell/run';
import { Screen, appendTo, bash, makeCall, runRest, runScript, wantsTerminal } from './shell/run';
import type { Playground, ShellState } from './playground';
import { clonePlayground, currentHost, echoOf, loginShell, nameShell } from './playground';
import { now } from './time';
import { mongoshAnswer, mongoshInput, mongoshPrompt } from './mongosh/repl';
import { settle } from './replset/set';
import type { Server } from './playground';

export interface ExecResult {
  playground: Playground;
  output: Line[];
  /** The lab clock when the line started, after it caught up with `now`. `Line.at` counts on. */
  began: number;
  /** The last line has no newline yet, so the next prompt goes on the same line. */
  partial: boolean;
  notes: Note[];
  /** `clear` ran: the terminal empties its screen before showing `output`. */
  clear: boolean;
  /** The next line typed is a password: the terminal doesn't show it, or shows stars. */
  secret: boolean;
}

/** Lab seconds per command typed, when the caller passes no real time. Tests rely on this. */
export const SECONDS_PER_COMMAND = 7;
const ANSWER_SECONDS = 2;

/** What one key press or one line works with: the copied playground, and where output goes. */
interface Turn {
  s: Session;
  io: Io;
  /** The lab clock moves on by `step` when the caller passes no real time. */
  tick(step: number): void;
  done(): ExecResult;
}

function begin(prev: Playground, now?: number): Turn {
  const playground = clonePlayground(prev);
  if (now !== undefined) {
    playground.clock = Math.max(playground.clock, Math.floor(now) - playground.start);
  }
  setFileClock(() => playground.start + playground.clock);
  setProcFiles((h, path) => procFile(playground, h, path));
  // Replica sets catch up with the clock before the line runs, so what it prints is as of now.
  settle(playground, (playground.start + playground.clock) * 1000);
  const began = playground.clock;
  const screen = new Screen(() => playground.clock);
  const s: Session = {
    playground,
    host: currentHost(playground),
    screen,
    notes: [],
    cleared: false,
    depth: 0,
  };
  return {
    s,
    io: {
      stdin: '',
      out: (t) => screen.write(t, 'out'),
      err: (t) => screen.write(t, 'err'),
      tty: true,
    },
    tick(step) {
      if (now !== undefined) return;
      playground.clock += step;
      settle(playground, (playground.start + playground.clock) * 1000);
    },
    done: () => ({
      playground: settled(playground),
      output: screen.lines,
      began,
      partial: screen.open,
      notes: s.notes,
      clear: s.cleared,
      secret: echoOf(playground.ask) !== 'plain',
    }),
  };
}

const newCtl = (): Ctl => ({ exit: false, code: 0, terminal: true });

/**
 * Runs what was typed or pasted before Enter: usually one line. Several lines run in order, as
 * bash reads a pasted block. When one of them asks a question or opens a shell, the rest wait for
 * the answer or for that shell to end. The playground passed in is never changed.
 *
 * `now` is the real time the learner pressed Enter, in seconds since 1970 (UTC). With it the lab
 * clock follows real time: it moves to `now`, unless commands that take time (a download, a
 * connection that times out) have already moved it further. Without it the clock steps by fixed
 * amounts, so the same input always gives the same output.
 */
export function exec(prev: Playground, input: string, now?: number): ExecResult {
  const turn = begin(prev, now);
  const { s, tick, done } = turn;
  const { playground, host } = s;
  const ctl = newCtl();

  if (host.mongosh && !playground.ask) {
    // Every Enter takes the lab clock on, a bare one too: mongosh prints an empty line for it.
    tick(SECONDS_PER_COMMAND);
    return after(turn, ctl, mongoshInput(s, host as Server, input));
  }
  if (playground.ask) {
    tick(ANSWER_SECONDS);
    return reply(turn, ctl, input);
  }
  if (!playground.pending && !input.trim()) return done();
  runLines(turn, input.split('\n'), ctl);
  return finish(turn, ctl);
}

/** After a command in mongosh: the shell goes on when mongosh ended with a status. */
function after(turn: Turn, ctl: Ctl, status: number | null): ExecResult {
  const { host } = turn.s;
  if (status === null) return turn.done();
  host.mongosh = undefined;
  host.shell.status = status;
  return finish(turn, ctl);
}

/**
 * The playground as it is at `now` when nobody types: a primary has been elected, a member has
 * finished its first sync, a firewalld --timeout rule has run out. Returns the playground passed
 * in when nothing in it can change by itself.
 */
export function catchUp(prev: Playground, now: number): Playground {
  const moves =
    Object.keys(prev.replsets ?? {}).length > 0 ||
    prev.servers.some((sv) => sv.firewalld?.timeouts.length);
  if (!moves || Math.floor(now) - prev.start <= prev.clock) return prev;
  return begin(prev, now).s.playground;
}

/** Answers the question the terminal waits on. */
function reply(turn: Turn, ctl: Ctl, input: string): ExecResult {
  const { s, io } = turn;
  const { playground, host } = s;
  const { ask, askOutput: to } = playground;
  playground.ask = null;
  delete playground.askOutput;
  if (ask!.kind === 'passwordPrompt')
    return after(turn, ctl, mongoshAnswer(s, host as Server, ask!, input));
  const file = (path?: string) => path && appendTo(host, path, host.shell.user);
  const sinks = { ...io, out: file(to?.out) || io.out, err: file(to?.err) || io.err };
  host.shell.status = answer(makeCall(s, [], sinks, ctl), ask!, input);
  // The next question of the same command has the same redirects.
  if (ctl.ask && to) ctl.ask.output = to;
  // The line that ran mongosh worked once the login did.
  if (ask!.kind === 'login' && (ctl.mongosh || !host.shell.status))
    (host as Server).worked.bash.push(host.shell.history.at(-1)!);
  return finish(turn, ctl);
}

/** Ctrl+C or Ctrl+D at one of mongosh's questions for a password. */
function abandon(turn: Turn): ExecResult | null {
  const { s, io } = turn;
  const { playground, host } = s;
  const { ask } = playground;
  if (ask?.kind !== 'login' && ask?.kind !== 'passwordPrompt') return null;
  playground.ask = null;
  if (ask.kind === 'login') {
    io.out('\n');
    host.shell.status = 1;
  }
  io.err('Error: The request was aborted by the user\n');
  return finish(turn, newCtl());
}

/**
 * Runs lines the shell has read, one complete command at a time, after any unfinished one. It
 * stops when a command exits or takes the terminal, with the lines after it in `ctl.rest`.
 */
function runLines({ s, io, tick }: Turn, lines: string[], ctl: Ctl): void {
  const { playground, host } = s;
  while (lines.length) {
    const read = playground.pending ?? [];
    let r: ParseResult;
    do {
      const line = lines[0]!;
      lines = lines.slice(1);
      if (line.includes('!') && inHeredoc(read)) {
        read.push(line);
        r = parse(read.join('\n'));
        continue;
      }
      const typed = expandHistory(host.shell.history, line, read.map((l) => l + '\n').join(''));
      if (!('text' in typed)) {
        if ('error' in typed) s.screen.write(`${bash(s)}: ${typed.error}\n`, 'err');
        else s.screen.write(`(the lab doesn't run ${typed.unsupported})\n`, 'info');
        // Only this line is lost: an unfinished command before it goes on.
        r = { kind: 'incomplete' };
        if (read.length) continue;
        break;
      }
      if (typed.text !== line) s.screen.write(`${typed.text}\n`, 'out');
      read.push(typed.text);
      r = parse(read.join('\n'));
    } while (r.kind === 'incomplete' && lines.length);
    playground.pending = r.kind === 'incomplete' && read.length ? read : null;
    if (playground.pending) return;
    if (r.kind === 'incomplete') continue;
    const src = read.join('\n');
    if (!src.trim()) continue;
    // On the laptop, a line that waited for an ssh session is over once another line is typed.
    delete host.shell.rest;
    tick(SECONDS_PER_COMMAND);
    remember(host.shell, src);

    if (r.kind === 'error') {
      s.screen.write(`${bash(s)}: syntax error near unexpected token \`${r.token}'\n`, 'err');
      host.shell.status = 2;
    } else if (r.kind === 'unsupported') {
      s.screen.write(`(the lab doesn't run ${r.what})\n`, 'info');
    } else {
      runScript(s, r.script, io, ctl);
      if (playground.at !== null && (ctl.mongosh || (!stopped(ctl) && host.shell.status === 0))) {
        playground.servers[playground.at]!.worked.bash.push(src);
      }
      if (stopped(ctl)) return leaveLines(ctl, lines);
      ctl.drop = false;
    }
  }
}

const inHeredoc = (read: string[]): boolean => {
  const r = parse(read.join('\n'));
  return r.kind === 'incomplete' && !!r.open && 'heredoc' in r.open;
};

/** Adds a command to the shell's history. RHEL's /etc/profile sets HISTCONTROL=ignoredups. */
function remember(shell: ShellState, src: string): void {
  // bash joins a line that ends in a backslash to the next one.
  const line = /['"]|<</.test(src) ? src : src.replaceAll('\\\n', '');
  if (shell.history[shell.history.length - 1] !== line) shell.history.push(line);
}

const stopped = (ctl: Ctl): boolean => ctl.exit || wantsTerminal(ctl);

function leaveLines(ctl: Ctl, lines?: string[]): void {
  if (lines?.length) ctl.rest = { list: [], script: [], ...ctl.rest, lines };
}

/** What the line typed leads to once it has run. */
function finish(turn: Turn, ctl: Ctl): ExecResult {
  const { s, io, done } = turn;
  const { playground } = s;
  for (;;) {
    const host = s.host;
    if (wantsTerminal(ctl)) {
      if (ctl.rest && !ctl.closed) host.shell.rest = ctl.rest;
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
    ctl = newCtl();
    runRest(s, rest, shell.status, io, ctl);
    if (stopped(ctl)) leaveLines(ctl, rest.lines);
    else {
      ctl.drop = false;
      runLines(turn, rest.lines ?? [], ctl);
    }
  }
}

/**
 * Ctrl+C. `typed` says whether there was text on the line, which is lost; mongosh leaves after a
 * second Ctrl+C on an empty one.
 */
export function interrupt(prev: Playground, typed: boolean, now?: number): ExecResult {
  const turn = begin(prev, now);
  const { s, io, done } = turn;
  const { playground, host } = s;
  const { ask } = playground;
  const left = abandon(turn);
  if (left) return left;
  if (ask?.kind === 'dnf') {
    // dnf catches the signal and ends by itself, so bash goes on with the rest of the line.
    io.out('^C');
    return reply(turn, newCtl(), '');
  }
  if (host.mongosh && !ask) {
    const sess = host.mongosh;
    io.out('\n');
    if (sess.pending || typed) {
      sess.pending = null;
      delete sess.interrupted;
    } else if (sess.interrupted) {
      host.mongosh = undefined;
      host.shell.status = 0;
      return finish(turn, newCtl());
    } else {
      sess.interrupted = true;
      io.out('(To exit, press Ctrl+C again or Ctrl+D or type .exit)\n');
    }
    return done();
  }
  // The terminal echoes no ^C while it hides a password.
  io.out(echoOf(ask) === 'nothing' ? '\n' : '^C\n');
  playground.ask = null;
  delete playground.askOutput;
  if (playground.pending) remember(host.shell, playground.pending.join('\n'));
  playground.pending = null;
  host.shell.status = 130;
  // The rest of the line is lost. Lines pasted below it still run.
  const lines = host.shell.rest?.lines;
  delete host.shell.rest;
  if (lines) host.shell.rest = { list: [], script: [], lines };
  return finish(turn, newCtl());
}

/** Ctrl+D on an empty line: the end of the input a shell, mongosh or a question reads. */
export function endOfInput(prev: Playground, now?: number): ExecResult {
  const turn = begin(prev, now);
  const { s, io, done } = turn;
  const { playground, host } = s;
  const ctl = newCtl();
  const left = abandon(turn);
  if (left) return left;
  if (playground.ask) {
    if (echoOf(playground.ask) === 'nothing') io.out('\n');
    return reply(turn, ctl, '');
  }
  if (host.mongosh) {
    if (host.mongosh.pending) return done();
    io.out('\n');
    host.mongosh = undefined;
    host.shell.status = 0;
    return finish(turn, ctl);
  }
  io.out('\n');
  const { shell } = host;
  if (playground.pending) {
    const lines = playground.pending;
    const src = lines.join('\n');
    const r = parse(src);
    const open = r.kind === 'incomplete' ? r.open : undefined;
    if (open && 'heredoc' in open) {
      const typedHere = shell.history
        .slice(shell.saved ?? 0)
        .join('\n')
        .split('\n');
      const at = shell.history.length === (shell.saved ?? 0) ? 1 : typedHere.length + 1;
      io.err(
        `${bash(s)}: warning: here-document at line ${at} delimited by end-of-file (wanted \`${open.heredoc}')\n`,
      );
      runLines(turn, [open.heredoc], ctl);
      if (shell.history.at(-1) === `${src}\n${open.heredoc}`)
        shell.history[shell.history.length - 1] = `${src}\n`;
      return finish(turn, ctl);
    }
    // After a backslash bash goes on reading the line.
    if (!open && src.endsWith('\\')) return done();
    playground.pending = null;
    if (open) io.err(`${bash(s)}: unexpected EOF while looking for matching \`${open.quote}'\n`);
    io.err(`${bash(s)}: syntax error: unexpected end of file\n`);
    shell.status = 2;
    // With a quote open bash stays. After `|`, `&&` or `||` it takes this as its own end.
    if (open) return done();
  }
  if (host === playground.laptop) {
    s.screen.write(`${LAPTOP_EXIT}\n`, 'info');
    return done();
  }
  ctl.exit = true;
  ctl.code = shell.status;
  return finish(turn, ctl);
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
  } else if (ctl.closed) {
    const { ip } = host as Server;
    io.out(`Connection to ${ip} closed by remote host.\nConnection to ${ip} closed.\n`);
    playground.at = null;
    playground.laptop.shell.status = 255;
  } else if (ctl.mongosh) {
    host.mongosh = ctl.mongosh;
  } else if (ctl.enter) {
    loadHistory(host, ctl.enter);
    nameShell(host, ctl.enter, ctl.enter.login ? undefined : host.shell);
    host.outer.push(host.shell);
    host.shell = ctl.enter;
    if (playground.at !== null) assignShellPid(host as Server, host.shell, false);
  } else {
    const server = playground.servers[ctl.login!]!;
    // A terminal still open there closes, and its shells save their history.
    for (const sh of [server.shell, ...[...server.outer].reverse()]) saveHistory(server, sh);
    server.shell = loginShell(LOGIN_USER, `/home/${LOGIN_USER}`);
    loadHistory(server, server.shell);
    nameShell(server, server.shell);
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
  return `[${sh.user}@${(sh.hostname ?? host.hostname).split('.')[0]} ${dir}]${sh.user === 'root' ? '#' : '$'} `;
}

/** Replica sets moved on while the command ran: elections and syncs up to the new time. */
function settled(playground: Playground): Playground {
  settle(playground, now(playground) * 1000);
  return playground;
}
