import { parse } from './shell/parse';
import type { Ctl, Line, Note, Session } from './shell/run';
import { Screen, bash, runScript } from './shell/run';
import type { Playground } from './playground';
import { clonePlayground, currentHost } from './playground';

export interface ExecResult {
  playground: Playground;
  output: Line[];
  /** The last line has no newline yet, so the next prompt goes on the same line. */
  partial: boolean;
  notes: Note[];
  /** `clear` ran: the terminal empties its screen before showing `output`. */
  clear: boolean;
}

/** The lab clock moves this much per command, for the time it takes to read and type. Illustrative. */
export const SECONDS_PER_COMMAND = 7;

/** Runs one line of input. The playground passed in is never changed. */
export function exec(prev: Playground, input: string): ExecResult {
  const playground = clonePlayground(prev);
  const host = currentHost(playground);
  const screen = new Screen();
  const s: Session = { playground, host, screen, notes: [], cleared: false, depth: 0 };
  const done = (): ExecResult => ({
    playground,
    output: screen.lines,
    partial: screen.open,
    notes: s.notes,
    clear: s.cleared,
  });

  if (!playground.pending && !input.trim()) return done();
  const src = playground.pending ? [...playground.pending, input].join('\n') : input;
  const r = parse(src);
  if (r.kind === 'incomplete') {
    playground.pending = src.split('\n');
    return done();
  }
  playground.pending = null;
  playground.clock += SECONDS_PER_COMMAND;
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
  const ctl: Ctl = { exit: false, code: 0 };
  const out = (t: string) => screen.write(t, 'out');
  const err = (t: string) => screen.write(t, 'err');
  runScript(s, r.script, { stdin: '', out, err }, ctl);
  if (ctl.enter) {
    host.outer.push(host.shell);
    host.shell = ctl.enter;
    return done();
  }
  if (ctl.exit && host.outer.length) {
    // Back to the shell that started this one, as when `sudo -i` returns.
    out(host.shell.login ? 'logout\n' : 'exit\n');
    host.shell = host.outer.pop()!;
    host.shell.status = ctl.code;
  } else if (ctl.exit && playground.at !== null) {
    // bash prints "logout" as the login shell ends, then OpenSSH reports the closed connection.
    out(`logout\nConnection to ${playground.servers[playground.at]!.ip} closed.\n`);
    playground.at = null;
    playground.laptop.shell.status = ctl.code;
  }
  return done();
}

/** Bash's PS1 on RHEL, `[\u@\h \W]\$ `, or PS2 while a command is unfinished. */
export function prompt(playground: Playground): string {
  if (playground.pending) return '> ';
  const host = currentHost(playground);
  const sh = host.shell;
  if (playground.at === null) return `you@laptop:${sh.cwd === sh.home ? '~' : sh.cwd}$ `;
  const dir =
    sh.cwd === sh.home ? '~' : sh.cwd === '/' ? '/' : sh.cwd.slice(sh.cwd.lastIndexOf('/') + 1);
  return `[${sh.user}@${host.hostname.split('.')[0]} ${dir}]${sh.user === 'root' ? '#' : '$'} `;
}
