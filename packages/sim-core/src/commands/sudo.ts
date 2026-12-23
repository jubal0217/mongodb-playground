import { isDir } from '../fs';
import { LOGIN_USER } from '../image';
import { makeShell } from '../playground';
import type { Call, Cmd, Ctl } from '../shell/run';
import type { User } from '../users';
import { findUser } from '../users';
import type { LongOpts } from './getopt';
import { getopt } from './getopt';

/**
 * sudo 1.9.5p2, RHEL 9's version: src/sudo_usage.h.in with the SELinux options RHEL builds in.
 * sudo wraps these to the terminal's width; the lab assumes 80 columns.
 */
const USAGE = [
  ' -h | -K | -k | -V',
  ' -v [-AknS] [-g group] [-h host] [-p prompt] [-u user]',
  ' -l [-AknS] [-g group] [-h host] [-p prompt] [-U user] [-u user] [command]',
  ' [-AbEHknPS] [-r role] [-t type] [-C num] [-D directory] [-g group] [-h host] [-p prompt] [-R directory] [-T timeout] [-u user] [VAR=value] [-i|-s] [<command>]',
  ' -e [-AknS] [-r role] [-t type] [-C num] [-D directory] [-g group] [-h host] [-p prompt] [-R directory] [-T timeout] [-u user] file ...',
];
const COLS = 80;

/** sudo's lib/util/lbuf.c: break at the last space that fits, indent the rest. */
export function wrap(line: string, cols: number, indent: number): string {
  const out: string[] = [];
  let cp = 0;
  let have = cols;
  while (cp < line.length) {
    let need = line.length - cp;
    let ep = -1;
    if (need > have) {
      ep = line.lastIndexOf(' ', cp + have - 1);
      if (ep < cp) ep = line.indexOf(' ', cp + have);
      if (ep >= 0) need = ep - cp;
    }
    out.push((cp ? ' '.repeat(indent) : '') + line.slice(cp, cp + need) + '\n');
    if (ep < 0) break;
    cp = ep;
    have = cols - indent;
    while (line[cp] === ' ' || line[cp] === '\t') cp++;
  }
  return out.join('');
}

const usage = (c: Call): number => {
  c.err(USAGE.map((u) => wrap(`usage: sudo${u}`, COLS, 'sudo'.length + 8)).join(''));
  return 1;
};

// prettier-ignore
const SUDO_LONG: LongOpts = {
  askpass: ['A', 0], 'auth-type': ['a', 1], background: ['b', 0], bell: ['B', 0],
  'close-from': ['C', 1], 'login-class': ['c', 1], chdir: ['D', 1], 'preserve-env': ['E', 2],
  edit: ['e', 0], group: ['g', 1], 'set-home': ['H', 0], help: ['h', 0], host: ['host', 1],
  login: ['i', 0], 'remove-timestamp': ['K', 0], 'reset-timestamp': ['k', 0], list: ['l', 0],
  'non-interactive': ['n', 0], 'preserve-groups': ['P', 0], prompt: ['p', 1], chroot: ['R', 1],
  role: ['r', 1], stdin: ['S', 0], shell: ['s', 0], type: ['t', 1], 'command-timeout': ['T', 1],
  'other-user': ['U', 1], user: ['u', 1], version: ['V', 0], validate: ['v', 0],
};
/** Accepted and ignored: no password is ever asked, and the lab doesn't model -E, -H or -P. */
const NO_OPS = new Set(['A', 'B', 'E', 'H', 'k', 'n', 'P', 'p', 'S']);

/**
 * PATH in the new shell, from sudo's secure_path or su's login PATH, /etc/profile's pathmunge
 * and ~/.bashrc.
 */
function shellPath(u: User, login: boolean, su: boolean): string {
  const root = u.uid === 0;
  let path = '/sbin:/bin:/usr/sbin:/usr/bin';
  if (login && su)
    path = root
      ? '/usr/local/sbin:/usr/local/bin:' + path
      : '/usr/local/bin:/bin:/usr/bin:/usr/local/sbin:/usr/sbin';
  else if (login) path = root ? '/usr/local/sbin:' + path : path + ':/usr/local/sbin';
  return root || u.home.startsWith('/home/') ? `${u.home}/.local/bin:${u.home}/bin:${path}` : path;
}

/** Makes `u`'s shell the one the learner types into next, or says why it can't. */
function enter(
  c: Call,
  u: User,
  login: boolean,
  su: boolean,
  shell = u.shell,
  arg0?: string,
): number {
  if (shell.endsWith('/nologin')) {
    c.out('This account is currently not available.\n');
    return 1;
  }
  if (!/\/(ba)?sh$/.test(shell)) {
    c.info(`(the lab doesn't run ${shell} as a shell)`);
    return 1;
  }
  const cwd = login && isDir(c.s.host, u.home) ? u.home : c.s.host.shell.cwd;
  c.ctl.enter = makeShell(u.name, u.home, shellPath(u, login, su), login, cwd);
  if (arg0) c.ctl.enter.arg0 = arg0;
  return 0;
}

/** `bash` on its own: a shell inside this one, with its directory and exported variables. */
export const bashCmd: Cmd = (c) => {
  if (c.argv.length > 1 || !c.stdinTty) {
    c.info("(the lab starts bash only on its own; it doesn't run scripts, -c or other options)");
    return 1;
  }
  const u = findUser(c.s.host, c.user)!;
  const sh = c.s.host.shell;
  if (u.name !== sh.user) return enter(c, u, false, false, '/bin/bash');
  const vars = Object.fromEntries(
    Object.entries(sh.vars).filter(([name]) => !sh.unexported?.includes(name)),
  );
  Object.assign(vars, c.env);
  c.ctl.enter = { ...makeShell(u.name, u.home, '', false, sh.cwd), vars };
  return 0;
};

/** cloud-user has passwordless sudo (cloud-init's NOPASSWD rule), so there is no password prompt. */
export function sudo(c: Call, run: (c: Call, from: 'shell' | 'sudo') => number): number {
  const p = getopt(
    'sudo',
    c.argv.slice(1),
    'Aa:BbC:c:D:Eeg:Hh::iKklnPp:R:r:SsT:t:U:u:Vv',
    SUDO_LONG,
    true,
    true,
  );
  if ('error' in p) {
    c.err(p.error);
    return usage(c);
  }
  let target = 'root';
  let mode = '';
  for (const [k, v] of p.opts) {
    if (k === 'u') target = v!;
    else if (k === 'i' || k === 's') {
      if (mode && mode !== k) {
        c.err('sudo: you may not specify both the -i and -s options\n');
        return usage(c);
      }
      mode = k;
    } else if (k === 'a' || k === 'c') return usage(c);
    else if (!NO_OPS.has(k)) {
      c.info(
        `(sudo ${k.length > 1 ? '--' : '-'}${k} isn't simulated; the lab runs commands with sudo, sudo -u, -i and -s)`,
      );
      return 1;
    }
  }
  if (!p.operands.length && !mode) return usage(c);
  if (c.user !== 'root' && c.user !== LOGIN_USER) {
    c.info(
      `(sudo would ask for ${c.user}'s password; in the lab only ${LOGIN_USER} and root use sudo)`,
    );
    return 1;
  }
  const u = findUser(c.s.host, target);
  if (!u) {
    c.err(`sudo: unknown user: ${target}\nsudo: unable to initialize policy plugin\n`);
    return 1;
  }
  if (!p.operands.length)
    return mode === 's'
      ? enter(c, u, false, false, '/bin/bash', '/bin/bash')
      : enter(c, u, true, false);
  if (!mode) return run({ ...c, argv: p.operands, user: u.name }, 'sudo');

  // With -i or -s, sudo hands the command to the shell as `-c`, so builtins work too. It runs in
  // a child shell: nothing it does reaches the learner's own shell.
  const sh = c.s.host.shell;
  const saved = { cwd: sh.cwd, oldCwd: sh.oldCwd, vars: { ...sh.vars }, user: sh.user };
  const ctl: Ctl = { exit: false, code: 0 };
  const { inline, shellName } = c.s;
  try {
    Object.assign(c.s, { inline: true, shellName: mode === 'i' ? '-bash' : '/bin/bash' });
    sh.user = u.name;
    if (mode === 'i' && isDir(c.s.host, u.home)) sh.cwd = u.home;
    return run({ ...c, argv: p.operands, user: u.name, ctl }, 'shell');
  } finally {
    Object.assign(sh, saved);
    Object.assign(c.s, { inline, shellName });
    // A question or a session the command opens is the learner's; only its `exit` isn't.
    c.ctl.ask = ctl.ask;
    c.ctl.enter = ctl.enter;
    c.ctl.login = ctl.login;
    c.ctl.mongosh = ctl.mongosh;
  }
}

/** util-linux's su. */
export const su: Cmd = (c) => {
  const p = getopt(
    'su',
    c.argv.slice(1),
    'c:fg:G:lmpPs:hVw:',
    { login: ['l', 0], command: ['c', 1], shell: ['s', 1] },
    true,
  );
  if ('error' in p) {
    c.err(`${p.error}Try 'su --help' for more information.\n`);
    return 1;
  }
  let login = p.opts.some(([k]) => k === 'l');
  if (p.operands[0] === '-') {
    login = true;
    p.operands.shift();
  }
  const other = p.opts.find(([k]) => !'lmpf'.includes(k));
  if (other || p.operands.length > 1) {
    c.info(`(the lab runs su, su -, and su - USER, without other options)`);
    return 1;
  }
  const name = p.operands[0] ?? 'root';
  const u = findUser(c.s.host, name);
  if (!u) {
    c.err(
      `su: user ${name} does not exist or the user entry does not contain all the required fields\n`,
    );
    return 1;
  }
  if (c.user !== 'root') {
    // pam_unix asks for the target's password. No account on a cloud image has one (root's is
    // locked), so it always fails.
    c.ctl.ask = { ask: { kind: 'password', user: name }, prompt: 'Password: ' };
    return 1;
  }
  return enter(c, u, login, true);
};
