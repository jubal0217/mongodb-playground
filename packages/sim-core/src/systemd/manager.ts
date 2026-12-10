import type { Server } from '../playground';
import type { Explain, JournalEntry } from './journal';

/**
 * The part of systemd 252 the lab acts out: unit files read from the server's own file system,
 * jobs that start and stop them, the journal entries systemd writes as it goes, and the
 * "changed on disk" check. Unit files are loaded the first time a command names them, and again
 * on `systemctl daemon-reload` (rpm triggers one after installing or removing a unit file).
 */

export const UNIT_DIRS = ['/etc/systemd/system', '/usr/lib/systemd/system'];

/** Services running on the image from boot. The lab doesn't act them out yet. */
export const IMAGE_UNITS: ReadonlySet<string> = new Set([
  'auditd.service',
  'chronyd.service',
  'cloud-init.service',
  'crond.service',
  'dbus-broker.service',
  'NetworkManager.service',
  'polkit.service',
  'rsyslog.service',
  'sshd.service',
  'systemd-journald.service',
  'systemd-logind.service',
  'tuned.service',
]);

export interface Systemd {
  /** The unit file text systemd last loaded, by unit name. */
  loaded: Record<string, string>;
  units: Record<string, UnitState>;
  journal: JournalEntry[];
  /** The next process ID and job ID. Both grow as the server runs. */
  nextPid: number;
  nextJob: number;
}

export interface UnitState {
  active: 'active' | 'inactive' | 'failed';
  sub: 'running' | 'exited' | 'dead' | 'failed';
  /** The service result: `success`, `exit-code`, `start-limit-hit`. */
  result: string;
  /** Times in milliseconds since 1970 (UTC). */
  activeEnter: number | null;
  activeExit: number | null;
  inactiveEnter: number | null;
  /** The main process, running or exited, and how it exited. */
  pid: number | null;
  exitStatus: number | null;
  /** The command line `ps` shows for the main process while it runs. */
  cmdline: string;
  /** The process name, when it isn't the command's own (a Python script runs as python3). */
  comm?: string;
  /** The last `systemctl reload`: its ExecReload= process. */
  reloadPid?: number;
  /** Start times inside the rate-limit window: 5 starts in 10 seconds is the default limit. */
  starts: number[];
}

export interface Unit {
  name: string;
  path: string;
  text: string;
  sections: Record<string, [string, string][]>;
}

/** systemctl adds `.service` to a name without a unit type, as unit_name_mangle() does. */
export function unitName(arg: string): string {
  return /\.(service|socket|target|timer|mount|path|slice|scope|device|swap|automount)$/.test(arg)
    ? arg
    : `${arg}.service`;
}

/** The unit file systemd would use: /etc/systemd/system wins over /usr/lib/systemd/system. */
export function findUnitFile(server: Server, name: string): { path: string; text: string } | null {
  for (const dir of UNIT_DIRS) {
    const f = server.fs.files[`${dir}/${name}`];
    if (f && f.link === undefined) return { path: `${dir}/${name}`, text: f.content };
  }
  return null;
}

/** systemd's INI-style unit syntax: sections, `Key=value`, `#` and `;` comments, `\` joins. */
export function parseUnit(text: string): Record<string, [string, string][]> {
  const sections: Record<string, [string, string][]> = {};
  let current: [string, string][] | null = null;
  const raw = text.replace(/\\\n/g, ' ').split('\n');
  for (const line of raw) {
    const l = line.trim();
    if (!l || l.startsWith('#') || l.startsWith(';')) continue;
    const sec = /^\[(.+)\]$/.exec(l);
    if (sec) {
      current = sections[sec[1]!] ??= [];
      continue;
    }
    const eq = l.indexOf('=');
    if (eq < 0 || !current) continue;
    current.push([l.slice(0, eq).trim(), l.slice(eq + 1).trim()]);
  }
  return sections;
}

export const setting = (u: Unit, section: string, key: string): string | undefined =>
  u.sections[section]?.filter(([k]) => k === key).pop()?.[1];

export const settings = (u: Unit, section: string, key: string): string[] =>
  (u.sections[section] ?? []).filter(([k]) => k === key).map(([, v]) => v);

/**
 * The unit as systemd has it loaded. A unit file nobody has named yet is loaded now; one that
 * changed on disk since stays as it was loaded until `daemon-reload`.
 */
export function loadUnit(server: Server, name: string): Unit | null {
  const sd = server.systemd;
  const file = findUnitFile(server, name);
  if (!file) return null;
  const text = sd.loaded[name] ?? file.text;
  sd.loaded[name] = text;
  return { name, path: file.path, text, sections: parseUnit(text) };
}

/** Whether `systemctl` should warn that the unit file changed since systemd loaded it. */
export function changedOnDisk(server: Server, name: string): boolean {
  const was = server.systemd.loaded[name];
  if (was === undefined) return false;
  const file = findUnitFile(server, name);
  return !file || file.text !== was;
}

/**
 * `systemctl daemon-reload`: read every loaded unit file again. Units an enabled link pulls in
 * (a `*.wants/` link) are loaded too, as systemd loads what its targets depend on.
 */
export function daemonReload(server: Server): void {
  const sd = server.systemd;
  const names = new Set(Object.keys(sd.loaded));
  for (const path of Object.keys(server.fs.files)) {
    const m = /^\/etc\/systemd\/system\/[^/]+\.wants\/([^/]+)$/.exec(path);
    if (m) names.add(m[1]!);
  }
  for (const name of names) {
    const file = findUnitFile(server, name);
    if (file) sd.loaded[name] = file.text;
    else delete sd.loaded[name];
  }
}

export function unitState(server: Server, name: string): UnitState {
  return (server.systemd.units[name] ??= {
    active: 'inactive',
    sub: 'dead',
    result: 'success',
    activeEnter: null,
    activeExit: null,
    inactiveEnter: null,
    pid: null,
    exitStatus: null,
    cmdline: '',
    starts: [],
  });
}

/** A new process ID. A RHEL 9 server starts a few processes between any two of ours. */
export function newPid(server: Server): number {
  const pid = server.systemd.nextPid;
  server.systemd.nextPid += 3 + (pid % 7);
  return pid;
}

export function newJob(server: Server): number {
  const job = server.systemd.nextJob;
  server.systemd.nextJob += 1 + (job % 3);
  return job;
}

/** Writes a journal entry as `ident[pid]` on behalf of `unit`. */
export function journal(
  server: Server,
  t: number,
  ident: string,
  pid: number,
  unit: string,
  msg: string,
  x?: Explain,
): void {
  server.systemd.journal.push({ t, host: server.hostname, ident, pid, unit, msg, ...(x && { x }) });
}

/** systemd's own entries are from PID 1. */
export const sdLog = (server: Server, t: number, unit: string, msg: string, x?: Explain): void =>
  journal(server, t, 'systemd', 1, unit, msg, x);

/** exit_status_to_string() with the LSB names, as the journal prints them. */
export function exitName(status: number, full: boolean): string | null {
  const libc: Record<number, string> = { 0: 'SUCCESS', 1: 'FAILURE' };
  const lsb: Record<number, string> = {
    2: 'INVALIDARGUMENT',
    3: 'NOTIMPLEMENTED',
    4: 'NOPERMISSION',
    5: 'NOTINSTALLED',
    6: 'NOTCONFIGURED',
    7: 'NOTRUNNING',
  };
  const systemd: Record<number, string> = { 200: 'CHDIR', 203: 'EXEC', 217: 'USER' };
  return libc[status] ?? systemd[status] ?? (full ? (lsb[status] ?? 'n/a') : null);
}

export function enabledState(server: Server, u: Unit): 'enabled' | 'disabled' | 'static' {
  const wanted = [...settings(u, 'Install', 'WantedBy'), ...settings(u, 'Install', 'RequiredBy')];
  if (!wanted.length) return 'static';
  const links = wanted.flatMap((t) => t.split(/\s+/)).map((t) => wantsLink(t, u.name));
  return links.some((l) => server.fs.files[l]?.link !== undefined) ? 'enabled' : 'disabled';
}

export const wantsLink = (target: string, name: string): string =>
  `/etc/systemd/system/${target}.wants/${name}`;
