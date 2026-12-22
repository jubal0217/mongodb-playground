import { exec } from './exec';
import { readFile } from './fs';
import type { ConfigResult } from './mongod/config';
import { readConfig } from './mongod/config';
import { resolve } from './mongod/process';
import type { Outcome } from './net';
import { connect } from './net';
import { readRepos } from './packages/repos';
import { ON_IMAGE_RPMS } from './packages/rhel';
import type { Playground, Server, ShellState } from './playground';
import { clonePlayground, focusServer } from './playground';
import type { MemberState } from './replset/set';
import { running, serverFor } from './replset/set';
import { unitState } from './systemd/manager';

/**
 * Read-only questions about a playground, for the scenarios' checks and hints. None of them
 * changes the playground they're given.
 */

/** MongoDB's 9.0 repository for RHEL 9 as dnf would use it, or what's wrong with it. */
export type RepoCheck =
  | { ok: true; file: string }
  | {
      ok: false;
      problem: 'missing' | 'rhel10' | 'other-release' | 'disabled' | 'no-gpgcheck' | 'gpgkey';
      file?: string;
      gpgkey?: string;
    };

export const GPG_KEY_URL = 'https://pgp.mongodb.com/server-9.asc';

export function mongodbRepo(sv: Server): RepoCheck {
  const repos = readRepos(sv).filter((r) => r.kind !== 'rhel');
  const file = (id: string) =>
    Object.keys(sv.fs.files).find(
      (p) => p.startsWith('/etc/yum.repos.d/') && sv.fs.files[p]!.content.includes(`[${id}]`),
    );
  const el9 = repos.find((r) => r.kind === 'mongodb-el9');
  if (!el9) {
    const near = repos.find((r) => r.kind === 'mongodb-el10' || r.kind === 'mongodb-other');
    if (!near) return { ok: false, problem: 'missing' };
    return {
      ok: false,
      problem: near.kind === 'mongodb-el10' ? 'rhel10' : 'other-release',
      file: file(near.id),
    };
  }
  const where = file(el9.id);
  if (!el9.enabled) return { ok: false, problem: 'disabled', file: where };
  if (!el9.gpgcheck) return { ok: false, problem: 'no-gpgcheck', file: where };
  if (el9.gpgkey !== GPG_KEY_URL) {
    return { ok: false, problem: 'gpgkey', file: where, gpgkey: el9.gpgkey ?? '' };
  }
  return { ok: true, file: where ?? '' };
}

/** Installed from a repository, or one of the image's own packages (rpm -q finds both). */
export const installed = (sv: Server, name: string): boolean =>
  Object.hasOwn(sv.rpm, name) || Object.hasOwn(ON_IMAGE_RPMS, name);

/** MongoDB's own SELinux policy module, which `sudo make install` adds at priority 200. */
export const selinuxPolicyInstalled = (sv: Server): boolean =>
  sv.selinux.modules.mongodb?.includes(200) ?? false;

/** A new TCP connection from server `from` to server `to` on `port`, as the network decides. */
export const reach = (pg: Playground, from: number, to: number, port: number): Outcome =>
  connect(pg, pg.servers[from]!, pg.servers[to]!, port);

/**
 * The same connection once `to`'s firewall reloads its permanent configuration: what a reboot
 * would leave. A rule added without --permanent is gone then.
 */
export function reachAfterReload(pg: Playground, from: number, to: number, port: number): Outcome {
  const sv = pg.servers[to]!;
  if (!sv.firewalld) return reach(pg, from, to, port);
  let copy = focusServer(clonePlayground({ ...pg, ask: null, pending: null }), to);
  copy.servers[to]!.mongosh = undefined;
  copy = exec(copy, 'sudo firewall-cmd -q --reload').playground;
  return reach(copy, from, to, port);
}

/** /etc/mongod.conf as mongod would read it at its next start. */
export function mongodConfig(sv: Server): ConfigResult | null {
  const f = readFile(sv, '/etc/mongod.conf', 'root');
  return 'error' in f ? null : readConfig(f.content);
}

/** The settings the running mongod started with, or null when it isn't running. */
export const mongodOptions = (sv: Server): Record<string, string> | null =>
  sv.mongod ? { ...sv.mongod.options } : null;

/** The addresses mongod listens on, as `ip:port`. */
export const mongodListens = (sv: Server): string[] => [...(sv.mongod?.listen ?? [])];

export interface SetView {
  name: string;
  /** Each member of the config by host, with the state of the server it names, if running. */
  members: { host: string; server: number | null; state: MemberState | 'DOWN' }[];
  primary: string | null;
}

/** A replica set as the servers see it now: its members and which one is primary. */
export function replicaSet(pg: Playground, name: string): SetView | null {
  const set = pg.replsets?.[name];
  if (!set) return null;
  const owner = pg.servers.find((sv) => sv.repl?.config?._id === name && sv.repl.config);
  const config = owner?.repl?.config;
  if (!config) return null;
  const members = config.members.map((m) => {
    // Names resolve as the member holding the config resolves them (its /etc/hosts).
    const found = serverFor(pg, owner, m.host);
    const k = found ?? -1;
    const sv = k >= 0 ? pg.servers[k]! : undefined;
    const up = sv && running(sv, name);
    return {
      host: m.host,
      server: k >= 0 ? k : null,
      state: up ? sv.repl!.state : ('DOWN' as const),
    };
  });
  const primary =
    set.primary === null ? null : (members.find((m) => m.server === set.primary)?.host ?? null);
  return { name, members, primary };
}

/** Every shell on the server the learner has typed into: the login shell and those under it. */
const shells = (sv: Server): ShellState[] => [...sv.outer, sv.shell];

/** Whether a command matching `re` was typed at a bash prompt on this server. */
export const ranInShell = (sv: Server, re: RegExp): boolean =>
  shells(sv).some((sh) => sh.history.some((line) => re.test(line)));

/** Whether something matching `re` was typed into mongosh on this server, by any user. */
export function ranInMongosh(sv: Server, re: RegExp): boolean {
  const open = sv.mongosh?.history ?? [];
  const saved = Object.entries(sv.fs.files)
    .filter(([p]) => p.endsWith('/.mongodb/mongosh/mongosh_repl_history'))
    .flatMap(([, f]) => f.content.split('\n'));
  return [...open, ...saved].some((line) => re.test(line));
}

/** The addresses this server's /etc/hosts gives a name. */
export function hostsEntry(sv: Server, name: string): string[] {
  const text = sv.fs.files['/etc/hosts']?.content ?? '';
  return text.split('\n').flatMap((raw) => {
    const [ip, ...names] = raw.replace(/#.*/, '').trim().split(/\s+/);
    return ip && names.some((n) => n.toLowerCase() === name.toLowerCase()) ? [ip] : [];
  });
}

/** The clone of MongoDB's policy repository, and its built package, wherever they are. */
export const policyCloned = (sv: Server): boolean =>
  Object.keys(sv.fs.files).some((p) => p.endsWith('/mongodb-selinux/Makefile'));
export const policyBuilt = (sv: Server): boolean =>
  Object.keys(sv.fs.files).some((p) => p.endsWith('/mongodb-selinux/build/targeted/mongodb.pp'));

/** Whether a unit starts at boot: its link in multi-user.target.wants. */
export const unitEnabled = (sv: Server, unit: string): boolean =>
  `/etc/systemd/system/multi-user.target.wants/${unit}` in sv.fs.files;

/**
 * The addresses mongod would listen on with these settings, names resolved as mongod resolves
 * them: '0.0.0.0' for all of them, null for a name this server can't resolve.
 */
export function bindAddresses(sv: Server, options: Map<string, string>): (string | null)[] {
  if (options.get('net.bindIpAll') === 'true') return ['0.0.0.0'];
  return (options.get('net.bindIp') ?? '127.0.0.1')
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean)
    .map((n) => resolve(sv, n));
}

export type ReachOutcome = Outcome;

/** mongod's service failed at its last start (a bad config, a locked data directory). */
export const mongodFailed = (sv: Server): boolean =>
  unitState(sv, 'mongod.service').active === 'failed';
