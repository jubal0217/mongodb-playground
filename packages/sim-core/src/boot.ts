import { children, readFile } from './fs';
import { BEFORE_TUNED, KERNEL_SETTINGS, LOGIN_USER } from './image';
import type { Playground, Server } from './playground';
import { loginShell, nameShell } from './playground';
import { saveHistory } from './shell/history';
import type { JobHooks } from './systemd/jobs';
import { startUnit, stopUnit } from './systemd/jobs';
import { loadUnit, newJob, unitState } from './systemd/manager';
import { applySysctlFiles, switchProfile, tunedState } from './tuned';

/**
 * A server going down and coming back. What was only in memory is gone: kernel settings made with
 * sysctl -w or by writing to /proc and /sys, firewalld's runtime rules, SELinux's mode, the journal
 * (RHEL 9 keeps it in /run unless /var/log/journal exists) and the login. Then the boot reads what
 * is on disk: sysctl's files, the enabled units in their order, and TuneD's profile.
 */

/** Seconds to go down, and to come up as far as a login. Illustrative. */
const DOWN = 6;
const UP = 19;

/** The unit names whose links are in a target's .wants directory. */
const wanted = (sv: Server, target: string): string[] =>
  children(sv, `/etc/systemd/system/${target}.wants`).sort();

function knowHost({ laptop }: Playground, sv: Server): void {
  const dir = '/home/you/.ssh';
  const own = { owner: 'you', group: 'you' };
  laptop.fs.dirs[dir] ??= { ...own, mode: 0o700 };
  const f = (laptop.fs.files[`${dir}/known_hosts`] ??= { ...own, content: '', mode: 0o600 });
  const line = `${sv.ip} ssh-ed25519 ${sv.hostKey}\n`;
  if (!f.content.includes(line)) f.content += line;
}

export function reboot(pg: Playground, sv: Server, hooks: JobHooks): void {
  for (const sh of [sv.shell, ...[...sv.outer].reverse()]) saveHistory(sv, sh);
  let t = (pg.start + pg.clock) * 1000;
  let took = 0;
  for (const name of ['mongod.service', 'firewalld.service']) {
    const u = unitState(sv, name).active === 'active' ? loadUnit(sv, name) : null;
    if (u) took = Math.max(took, stopUnit(sv, u, t, newJob(sv), pg));
  }
  pg.clock += Math.ceil(took / 1000) + DOWN;
  sv.booted = pg.start + pg.clock;
  t = sv.booted * 1000;

  sv.worked.beforeRestart = sv.worked.bash.length;
  sv.systemd = {
    loaded: {},
    units: {},
    journal: [],
    nextPid: 1100 + (sv.systemd.nextPid % 300),
    nextJob: 180 + (sv.systemd.nextJob % 60),
  };
  const [, mode] = /^SELINUX=(\w+)/m.exec(sv.fs.files['/etc/selinux/config']?.content ?? '') ?? [];
  sv.selinux.enforcing = mode !== 'permissive' && mode !== 'disabled';
  const own = readFile(sv, '/etc/hostname', 'root');
  if ('content' in own && own.content.trim()) sv.hostname = own.content.trim();

  for (const [path, content] of Object.entries({ ...KERNEL_SETTINGS, ...BEFORE_TUNED })) {
    const f = sv.fs.files[path];
    if (f) Object.assign(f, { content, mtime: sv.booted });
  }
  applySysctlFiles(sv);
  const early = wanted(sv, 'basic.target');
  const late = wanted(sv, 'multi-user.target').filter((n) => !early.includes(n));
  const start = (name: string, at: number) => {
    const u = loadUnit(sv, name);
    if (u) startUnit(pg, sv, u, t + at * 1000, newJob(sv), hooks);
  };
  for (const name of early) start(name, 2);
  for (const name of late) if (name !== 'mongod.service') start(name, 4);
  // TuneD applies the profile it had, on settings that are the kernel's own again.
  const active = readFile(sv, '/etc/tuned/active_profile', 'root');
  const profiles =
    'content' in active ? active.content.split(/\s+/).filter(Boolean) : tunedState(sv).profiles;
  sv.tuned = { profiles: [], before: {} };
  const chosen = sv.fs.files['/etc/tuned/profile_mode']?.content;
  if (switchProfile(sv, profiles)) sv.tuned = { profiles, before: {} };
  if (chosen) sv.fs.files['/etc/tuned/profile_mode']!.content = chosen;
  if (late.includes('mongod.service')) start('mongod.service', 7);

  pg.clock += UP;
  // The login that just ended came from the laptop, which knows the server's key by now.
  sv.lastLogin ??= pg.start;
  knowHost(pg, sv);
  sv.outer = [];
  sv.mongosh = undefined;
  sv.shell = loginShell(LOGIN_USER, `/home/${LOGIN_USER}`);
  nameShell(sv, sv.shell);
}
