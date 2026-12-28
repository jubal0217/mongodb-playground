import { children, isDir, resolvePath, stat } from '../fs';
import { NOT_INSTALLED } from '../image';
import { BASH_BUILTINS, USR_BIN, USR_SBIN } from '../image-commands';
import type { Ask, FileNode, Host } from '../playground';
import type { Call, Cmd } from '../shell/run';
import { bash } from '../shell/run';
import { BUILTINS, cdProgram, echo, falseCmd, printf, pwdProgram, trueCmd } from './builtins';
import { answerCopy, cp, mv } from './copy';
import { answerDnf, dnf } from './dnf';
import { firewallCmd } from './firewall-cmd';
import { rpm } from './rpm';
import { cat, clear, tee } from './files';
import { ls, mkdir, rmdir, touch } from './fileops';
import { grep, head, sed, sort, tail, wc } from './text';
import { getent, ip, ping, ss } from './netinfo';
import { pgrep, ps, top } from './procs';
import { answerRm, rm } from './remove';
import { sysctl } from './settings';
import {
  date,
  df,
  free,
  hostname,
  hostnamectl,
  lsblk,
  nproc,
  sleep,
  uname,
  uptime,
  w,
  who,
} from './sysinfo';
import { groupsCmd, id, whoami } from './ids';
import { answerHostKey, ssh } from './ssh';
import { bashCmd, su, sudo } from './sudo';
import { git } from './git';
import { journalctl } from './journalctl';
import { make } from './make';
import { mongod } from './mongod';
import { mongosh } from './mongosh';
import { getenforce, semodule, sestatus, setenforce } from './selinux';
import { answerPolkit, systemctl } from './systemctl';
import {
  blockdev,
  chronyc,
  findmnt,
  pidof,
  rebootCmd,
  swapon,
  timedatectl,
  tunedAdm,
} from './oschecks';

/** Programs on the lab servers, looked up after the builtins. sudo sees only these. */
const PROGRAMS = new Map<string, Cmd>([
  ['bash', bashCmd],
  ['cat', cat],
  ['cd', cdProgram],
  ['clear', clear],
  ['cp', cp],
  ['dnf', (c) => dnf(c)],
  ['echo', echo],
  ['false', falseCmd],
  ['firewall-cmd', firewallCmd],
  ['getenforce', getenforce],
  ['git', git],
  ['grep', grep],
  ['groups', groupsCmd],
  ['head', head],
  ['id', id],
  ['journalctl', journalctl],
  ['ls', ls],
  ['make', make],
  ['mkdir', mkdir],
  ['mongod', mongod],
  ['mongosh', (c) => mongosh(c)],
  ['mv', mv],
  ['printf', printf],
  ['rm', rm],
  ['rmdir', rmdir],
  ['rpm', rpm],
  ['sed', sed],
  ['semodule', semodule],
  ['sestatus', sestatus],
  ['setenforce', setenforce],
  ['sleep', sleep],
  ['sort', sort],
  ['pwd', pwdProgram],
  // Looked up when called: ssh.ts imports the shell runner, which imports this file.
  ['ssh', (c) => ssh(c)],
  ['su', su],
  ['sysctl', (c) => sysctl(c)],
  ['sudo', (c) => sudo(c, dispatch)],
  // systemctl runs ExecStart= scripts through the shell runner, which imports this file.
  ['systemctl', (c) => systemctl(c)],
  ['tail', tail],
  ['tee', tee],
  ['top', top],
  ['touch', touch],
  ['true', trueCmd],
  ['wc', wc],
  ['date', date],
  ['getent', getent],
  ['ip', ip],
  ['pgrep', pgrep],
  ['ping', ping],
  ['ps', ps],
  ['ss', ss],
  ['df', df],
  ['free', free],
  ['hostname', hostname],
  ['hostnamectl', hostnamectl],
  ['lsblk', lsblk],
  ['nproc', nproc],
  ['uname', uname],
  ['uptime', uptime],
  ['w', w],
  ['who', who],
  ['whoami', whoami],
  ['yum', (c) => dnf(c)],
  ['blockdev', blockdev],
  ['chronyc', chronyc],
  ['findmnt', findmnt],
  ['pidof', pidof],
  // As systemctl: the units' scripts run through the shell runner.
  ['reboot', (c) => rebootCmd(c)],
  ['shutdown', (c) => rebootCmd(c)],
  ['poweroff', (c) => rebootCmd(c)],
  ['halt', (c) => rebootCmd(c)],
  ['swapon', swapon],
  ['timedatectl', timedatectl],
  ['tuned-adm', (c) => tunedAdm(c)],
]);

/**
 * Whether the server has this program: from the image, or from a package once that is installed.
 * nftables' iptables is a link the lab's package data has under another name.
 */
function has(host: Host, dir: string, name: string): boolean {
  if ((dir === '/usr/bin' ? USR_BIN : USR_SBIN).has(name)) return true;
  const file = name === 'iptables' ? 'iptables-nft' : name;
  return `${dir}/${file}` in host.fs.files;
}

/** The program a path leads to (`/bin/ls`, `/usr/bin/mongod`), or what the shell says instead. */
function programAt(c: Call, typed: string): { name: string } | { error: string } {
  const host = c.s.host;
  const path = resolvePath(host, typed, true);
  const [, dir, name] = /^(\/usr\/s?bin)\/([^/]+)$/.exec(path) ?? [];
  if (dir && name && has(host, dir, name)) return { name };
  const st = stat(host, path, c.user, true);
  if (typeof st === 'string') return { error: st };
  if (st.dir) return { error: 'Is a directory' };
  if (!((st.node as FileNode).mode & 0o111)) return { error: 'Permission denied' };
  return { name: typed };
}

export function dispatch(c: Call, from: 'shell' | 'sudo'): number {
  let name = c.argv[0]!;
  const builtin = from === 'shell' ? BUILTINS.get(name) : undefined;
  c.s.ran = { name: name.replace(/.*\//, ''), builtin: !!builtin };
  if (builtin) return builtin(c);
  if (c.s.host === c.s.playground.laptop) return onLaptop(c, name);
  const prefix = from === 'sudo' ? 'sudo: ' : `${bash(c.s)}: `;
  if (name.includes('/')) {
    const at = programAt(c, name);
    if ('error' in at) {
      c.err(`${prefix}${name}: ${from === 'sudo' ? 'command not found' : at.error}\n`);
      return from === 'sudo' ? 1 : at.error.startsWith('No such file') ? 127 : 126;
    }
    if (at.name.includes('/')) {
      c.info("(the lab doesn't run scripts or programs of your own)");
      return 1;
    }
    name = at.name;
    c = { ...c, argv: [name, ...c.argv.slice(1)] };
  }
  const installed = has(c.s.host, '/usr/bin', name) || has(c.s.host, '/usr/sbin', name);
  const prog = installed && PROGRAMS.get(name);
  if (prog) return prog(c);
  if (installed || (from === 'shell' && BASH_BUILTINS.has(name))) {
    c.info(`(${name} is on this server, but the lab doesn't act it out yet)`);
    return 1;
  }
  c.err(`${prefix}${name}: command not found\n`);
  if (Object.hasOwn(NOT_INSTALLED, name)) {
    const tip = NOT_INSTALLED[name];
    c.note(`${name} isn't installed on this RHEL 9 image.${tip ? ' ' + tip : ''}`, 'info');
  }
  return from === 'sudo' ? 1 : 127;
}

/** What Tab offers for the first word of a command. */
export function commandNames(host: Host): string[] {
  // Only a server has /usr/bin. On the laptop the lab runs ssh, clear and the shell's builtins.
  if (!isDir(host, '/usr/bin')) return ['clear', 'ssh', ...BUILTINS.keys()];
  return [...programsIn(host, '/usr/bin'), ...programsIn(host, '/usr/sbin'), ...BASH_BUILTINS];
}

/** The programs in a directory: the image's own aren't in the lab's file system. */
export function programsIn(host: Host, dir: string): string[] {
  const image = dir === '/usr/bin' ? USR_BIN : dir === '/usr/sbin' ? USR_SBIN : [];
  const added = children(host, dir).map((n) => (n === 'iptables-nft' ? 'iptables' : n));
  return [...new Set([...image, ...added])];
}

/** Answers a question a command put to the learner. Returns the command's exit status. */
export function answer(c: Call, ask: Ask, input: string): number {
  if (ask.kind === 'hostkey') return answerHostKey(c, ask, input);
  if (ask.kind === 'dnf') return answerDnf(c, ask, input);
  if (ask.kind === 'polkit') return answerPolkit(c, ask.verb, ask.unit);
  if (ask.kind === 'rm') return answerRm(c, ask, input);
  if (ask.kind === 'overwrite') return answerCopy(c, ask, input);
  if (ask.kind === 'login') return mongosh({ ...c, argv: ask.argv, user: ask.user }, input);
  if (ask.kind === 'passwordPrompt') throw new Error('mongosh answers passwordPrompt() itself');
  // A cloud image sets no passwords (root's is locked, cloud-user logs in by key), so none is right.
  // PAM waits about 2 seconds after a failure, then su about 1. Only su's second is added here.
  c.s.playground.clock += 1;
  c.err('su: Authentication failure\n');
  if (ask.user === 'root')
    c.note('Root has no password on a cloud image. Use sudo -i, or sudo su -.', 'info');
  return 1;
}

function onLaptop(c: Call, name: string): number {
  name = name.replace(/^(\/usr)?\/bin\//, '');
  if (name === 'clear') return clear(c);
  if (name === 'ssh') return ssh(c);
  if (PROGRAMS.has(name) || USR_BIN.has(name) || USR_SBIN.has(name) || BASH_BUILTINS.has(name)) {
    c.info("(the lab doesn't simulate your laptop's own tools; ssh to a server first)");
    return 1;
  }
  c.err(`bash: ${name}: command not found\n`);
  return 127;
}
