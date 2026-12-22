import { NOT_INSTALLED, ON_IMAGE } from '../image';
import type { Call, Cmd } from '../shell/run';
import { bash } from '../shell/run';
import { BUILTINS, echo, falseCmd, printf, pwd, trueCmd } from './builtins';
import { dnf } from './dnf';
import { firewallCmd } from './firewall-cmd';
import { rpm } from './rpm';
import { cat, clear, tee } from './files';
import { cp, ls, mkdir, mv, rm, rmdir, touch } from './fileops';
import { grep, head, sed, sort, tail, wc } from './text';
import { getent, ip, ping, ss } from './netinfo';
import { pgrep, ps, top } from './procs';
import { sysctl } from './settings';
import {
  date,
  df,
  free,
  hostname,
  hostnamectl,
  lsblk,
  nproc,
  uname,
  uptime,
  w,
  who,
} from './sysinfo';
import { groupsCmd, id, whoami } from './ids';
import { ssh } from './ssh';
import { su, sudo } from './sudo';
import { git } from './git';
import { journalctl } from './journalctl';
import { make } from './make';
import { mongod } from './mongod';
import { mongosh } from './mongosh';
import { getenforce, semodule, sestatus, setenforce } from './selinux';
import { systemctl } from './systemctl';

/** Programs on the lab servers, looked up after the builtins. sudo sees only these. */
const PROGRAMS = new Map<string, Cmd>([
  ['cat', cat],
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
  ['mongosh', mongosh],
  ['mv', mv],
  ['printf', printf],
  ['rm', rm],
  ['rmdir', rmdir],
  ['rpm', rpm],
  ['sed', sed],
  ['semodule', semodule],
  ['sestatus', sestatus],
  ['setenforce', setenforce],
  ['sort', sort],
  ['pwd', pwd],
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
]);

/** Programs from packages the image doesn't have: "command not found" until one is installed. */
const FROM_PACKAGE: Record<string, string> = {
  'firewall-cmd': '/usr/bin/firewall-cmd',
  git: '/usr/bin/git',
  make: '/usr/bin/make',
  mongod: '/usr/bin/mongod',
  mongosh: '/usr/bin/mongosh',
};

/** Installed with firewalld, but not acted out: one dim line instead of a false answer. */
const FROM_PACKAGE_ONLY: Record<string, string> = {
  'firewall-offline-cmd': '/usr/bin/firewall-offline-cmd',
  firewalld: '/usr/sbin/firewalld',
  ipset: '/usr/sbin/ipset',
  iptables: '/usr/sbin/iptables-nft',
  nft: '/usr/sbin/nft',
};

/** Finds and runs `argv[0]`: a builtin, then a program, then the real error for a missing one. */
export function dispatch(c: Call, from: 'shell' | 'sudo'): number {
  const name = c.argv[0]!;
  const builtin = from === 'shell' ? BUILTINS.get(name) : undefined;
  if (builtin) return builtin(c);
  if (c.s.host === c.s.playground.laptop) return onLaptop(c, name);
  const prog = PROGRAMS.get(name);
  const binary = FROM_PACKAGE[name];
  if (prog && (!binary || c.s.host.fs.files[binary])) return prog(c);

  const prefix = from === 'sudo' ? 'sudo: ' : `${bash(c.s)}: `;
  if (name.includes('/') && from === 'shell') {
    c.err(`${bash(c.s)}: ${name}: No such file or directory\n`);
    return 127;
  }
  const only = FROM_PACKAGE_ONLY[name];
  if (ON_IMAGE.has(name) || (only && c.s.host.fs.files[only])) {
    c.info(`(${name} is on RHEL 9, but the lab doesn't act it out yet)`);
    return 1;
  }
  c.err(`${prefix}${name}: command not found\n`);
  if (Object.hasOwn(NOT_INSTALLED, name)) {
    const tip = NOT_INSTALLED[name];
    c.note(`${name} isn't installed on this RHEL 9 image.${tip ? ' ' + tip : ''}`, 'info');
  }
  return from === 'sudo' ? 1 : 127;
}

function onLaptop(c: Call, name: string): number {
  if (name === 'clear') return clear(c);
  if (name === 'ssh') return ssh(c);
  if (PROGRAMS.has(name) || ON_IMAGE.has(name)) {
    c.info("(the lab doesn't simulate your laptop's own tools; ssh to a server first)");
    return 1;
  }
  c.err(`bash: ${name}: command not found\n`);
  return 127;
}
