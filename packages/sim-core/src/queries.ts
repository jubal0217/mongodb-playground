import { readFile } from './fs';
import type { ConfigResult } from './mongod/config';
import { readConfig } from './mongod/config';
import { resolve } from './mongod/process';
import { afterReload } from './firewalld/daemon';
import { denyingRule, openInZone, verdict, zoneFor } from './firewalld/filter';
import type { Outcome } from './net';
import { addressOf, connect } from './net';
import { readRepos } from './packages/repos';
import { ON_IMAGE_RPMS } from './packages/rhel';
import type { Playground, Server } from './playground';
import type { MemberState } from './replset/set';
import { running, serverFor } from './replset/set';
import { HISTORY_FILE } from './shell/history';
import { unitState } from './systemd/manager';

/**
 * Questions about a playground, for the scenarios' checks and hints. Some of them can write to it:
 * reach() and firewall() drop firewalld --timeout rules that have run out, and mongodFailed()
 * adds mongod's unit state when there is none.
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

/** Installed from a repository, or one of the image packages in ON_IMAGE_RPMS. */
export const installed = (sv: Server, name: string): boolean =>
  Object.hasOwn(sv.rpm, name) || Object.hasOwn(ON_IMAGE_RPMS, name);

/** MongoDB's own SELinux policy module, which `sudo make install` adds at priority 200. */
export const selinuxPolicyInstalled = (sv: Server): boolean =>
  sv.selinux.modules.mongodb?.includes(200) ?? false;

export const reach = (pg: Playground, from: number, to: number, port: number): Outcome =>
  connect(pg, pg.servers[from]!, pg.servers[to]!, port);

/**
 * How a server's firewall treats new connections: `open`, `closed` (nothing opens the port), or
 * `denied` (the zone opens it, but another rule turns the connection away). A rejecting rule
 * looks like "Connection refused" to the client, so the connection's outcome can't tell.
 */
export type FirewallView = 'open' | 'closed' | 'denied';

export function firewall(pg: Playground, from: number, to: number, port: number): FirewallView {
  const target = pg.servers[to]!;
  const src = addressOf(pg, pg.servers[from]!);
  if (from === to || verdict(target, pg.clock, src, port) === 'accept') return 'open';
  return openInZone(target, pg.clock, src, port) ? 'denied' : 'closed';
}

/** The playground once `to`'s firewall has reloaded. */
const reloaded = (pg: Playground, to: number): Playground => ({
  ...pg,
  servers: pg.servers.map((sv, k) => (k === to ? { ...sv, firewalld: afterReload(sv) } : sv)),
});

/**
 * The same once `to`'s firewall reloads its permanent configuration. A rule added without
 * --permanent is gone then.
 */
export const firewallAfterReload = (
  pg: Playground,
  from: number,
  to: number,
  port: number,
): FirewallView => firewall(reloaded(pg, to), from, to, port);

/** What a zone of `k`'s firewall holds once it reloads: its sources, and the ports it opens itself. */
export function zonesAfterReload(
  pg: Playground,
  k: number,
): Record<string, { sources: string[]; ports: string[] }> {
  const zones = reloaded(pg, k).servers[k]!.firewalld?.zones ?? {};
  return Object.fromEntries(
    Object.entries(zones).map(([name, z]) => [
      name,
      { sources: [...z.sources], ports: z.ports.map(([port, protocol]) => `${port}/${protocol}`) },
    ]),
  );
}

/** The zone that `to`'s firewall puts connections from `from` in once it reloads. */
export function zoneAfterReload(pg: Playground, from: number, to: number): string | null {
  const rt = reloaded(pg, to).servers[to]!.firewalld;
  return rt ? zoneFor(rt, addressOf(pg, pg.servers[from]!)) : null;
}

/**
 * What still denies the connection after a reload: a rich rule in its zone, panic mode, or
 * something else (a policy or a direct rule).
 */
export function firewallDenies(
  pg: Playground,
  from: number,
  to: number,
  port: number,
): { zone: string; rule: string } | 'panic' | 'other' {
  const sv = reloaded(pg, to).servers[to]!;
  if (sv.firewalld?.panic) return 'panic';
  return denyingRule(sv, pg.clock, addressOf(pg, pg.servers[from]!), port) ?? 'other';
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

/**
 * Whether a line matching `re` was typed into a shell on this server, by any user: in a shell
 * that is still open, or in one that has exited and left its lines in ~/.bash_history.
 */
export const ranInShell = (sv: Server, re: RegExp): boolean =>
  [...sv.outer, sv.shell].some((sh) => sh.history.some((line) => re.test(line))) ||
  inFiles(sv, HISTORY_FILE).some((line) => re.test(line));

/** The lines of every file whose path ends in `/name`. */
const inFiles = (sv: Server, name: string): string[] =>
  Object.entries(sv.fs.files)
    .filter(([p]) => p.endsWith(`/${name}`))
    .flatMap(([, f]) => f.content.split('\n'));

/** Whether something matching `re` was typed into mongosh on this server, by any user. */
export function ranInMongosh(sv: Server, re: RegExp): boolean {
  const open = sv.mongosh?.history ?? [];
  const saved = inFiles(sv, '.mongodb/mongosh/mongosh_repl_history');
  return [...open, ...saved].some((line) => re.test(line));
}

/**
 * mongosh is open on server `k` and connected to that server's own mongod, or to its replica set
 * as a whole.
 */
export function mongoshAtHome(pg: Playground, k: number): boolean {
  const sess = pg.servers[k]!.mongosh;
  return !!sess && (!!sess.rs || !!sess.target?.loopback || sess.target?.server === k);
}

/** The addresses this server's /etc/hosts gives a name. */
export function hostsEntry(sv: Server, name: string): string[] {
  const text = sv.fs.files['/etc/hosts']?.content ?? '';
  return text.split('\n').flatMap((raw) => {
    const [ip, ...names] = raw.replace(/#.*/, '').trim().split(/\s+/);
    return ip && names.some((n) => n.toLowerCase() === name.toLowerCase()) ? [ip] : [];
  });
}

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

/**
 * mongod's service failed at its last start (a bad config, a locked data directory), and nobody
 * has changed mongod.conf or installed the package again since.
 */
export function mongodFailed(pg: Playground, k: number): boolean {
  const sv = pg.servers[k]!;
  const { active, inactiveEnter } = unitState(sv, 'mongod.service');
  if (active !== 'failed') return false;
  const edited = sv.fs.files['/etc/mongod.conf']?.mtime ?? 0;
  const installedAt = sv.rpm['mongodb-org-server']?.installedAt ?? 0;
  return Math.max(edited, pg.start + installedAt) <= (inactiveEnter ?? Infinity) / 1000;
}
