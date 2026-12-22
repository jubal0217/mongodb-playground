import type { Playground, Server } from '@playground/sim-core';
import { queries } from '@playground/sim-core';
import type { Verdict } from './define';
import { no, ok } from './define';

/**
 * The checks scenarios share (plan §6.2). Each looks at the playground and says whether a step
 * is done there, with a reason for the hint when it isn't.
 */

const sv = (pg: Playground, k: number): Server => pg.servers[k]!;

/** MongoDB's 9.0 repository for RHEL 9, usable: why is the problem queries.mongodbRepo found. */
export function repoConfigured(pg: Playground, k: number): Verdict {
  const r = queries.mongodbRepo(sv(pg, k));
  return r.ok ? ok : no(r.problem);
}

export const packageInstalled =
  (...names: string[]) =>
  (pg: Playground, k: number): Verdict => {
    const missing = names.find((n) => !queries.installed(sv(pg, k), n));
    return missing ? no(`missing:${missing}`) : ok;
  };

export const selinuxPolicyInstalled = (pg: Playground, k: number): Verdict =>
  queries.selinuxPolicyInstalled(sv(pg, k)) ? ok : no('not-installed');

/**
 * New connections from `from` to `to` on `port` get past `to`'s firewall, now and after a
 * reload. Whether anything listens there is another step's business.
 */
export function firewallAllows(pg: Playground, from: number, to: number, port: number): Verdict {
  const passes = (o: queries.ReachOutcome) => o === 'ok' || o === 'refused';
  if (!passes(queries.reach(pg, from, to, port))) return no('blocked');
  if (!passes(queries.reachAfterReload(pg, from, to, port))) return no('runtime-only');
  return ok;
}

export interface MongodSettings {
  replSetName?: string;
  /** Addresses the running mongod must listen on (with its port). */
  listens?: string[];
}

/**
 * mongod runs with these settings. Reasons: not-running, failed (its last start failed),
 * old-config (the file has them but mongod read it before), or missing (neither has them).
 */
export function mongodStartedWith(pg: Playground, k: number, want: MongodSettings = {}): Verdict {
  const s = sv(pg, k);
  const opts = queries.mongodOptions(s);
  const has = (o: Record<string, string>, listen: string[]) =>
    (want.replSetName === undefined || o['replication.replSetName'] === want.replSetName) &&
    (want.listens ?? []).every(
      (a) => listen.includes(a) || listen.includes(`0.0.0.0:${a.split(':')[1]}`),
    );
  if (opts && has(opts, queries.mongodListens(s))) return ok;
  if (!opts) return no(queries.mongodFailed(s) ? 'failed' : 'not-running');
  const file = queries.mongodConfig(s);
  if (file?.ok) {
    const port = file.options.get('net.port') ?? '27017';
    const listen = queries
      .bindAddresses(s, file.options)
      .flatMap((ip) => (ip ? [`${ip}:${port}`] : []));
    if (has(Object.fromEntries(file.options), listen)) return no('old-config');
  }
  return no('missing');
}

/** The set has a primary and `n` members, each primary or secondary. */
export function replSetHealthy(pg: Playground, name: string, n: number): Verdict {
  const set = queries.replicaSet(pg, name);
  if (!set) return no('not-initiated');
  if (set.members.length < n) return no('members');
  if (!set.primary) return no('no-primary');
  const healthy = set.members.filter((m) => m.state === 'PRIMARY' || m.state === 'SECONDARY');
  return healthy.length >= n ? ok : no('syncing');
}

/** A command matching `re` was typed at a bash prompt on the server. */
export const ranInShell =
  (re: RegExp) =>
  (pg: Playground, k: number): Verdict =>
    queries.ranInShell(sv(pg, k), re) ? ok : no('not-run');

/** Something matching `re` was typed into mongosh on the server. */
export const ranInMongosh =
  (re: RegExp) =>
  (pg: Playground, k: number): Verdict =>
    queries.ranInMongosh(sv(pg, k), re) ? ok : no('not-run');

/** All of the checks pass; the first that doesn't gives its reason. */
export const all =
  (...checks: ((pg: Playground, k: number) => Verdict)[]) =>
  (pg: Playground, k: number): Verdict => {
    for (const c of checks) {
      const v = c(pg, k);
      if (!v.ok) return v;
    }
    return ok;
  };
