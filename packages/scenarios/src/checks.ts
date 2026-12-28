import type { Playground, Server } from '@playground/sim-core';
import { queries } from '@playground/sim-core';
import type { Hint, HintContext, Verdict } from './define';
import { no, ok } from './define';

/**
 * The checks scenarios share. Each looks at the playground and says whether a step is done
 * there, with a reason for the hint when it isn't.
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
 * reload. Whether anything listens there is another step's business. Reasons: blocked (reloading
 * after opening the port helps), denied (the port is open, but something in the permanent
 * configuration turns the connection away), or runtime-only.
 */
export function firewallAllows(pg: Playground, from: number, to: number, port: number): Verdict {
  const now = queries.firewall(pg, from, to, port);
  if (now === 'closed') return no('blocked');
  const later = queries.firewallAfterReload(pg, from, to, port);
  if (later === 'denied') return no('denied');
  if (now === 'denied') return no('blocked');
  return later === 'open' ? ok : no('runtime-only');
}

export interface MongodSettings {
  replSetName?: string;
  /** Addresses the running mongod must listen on (with its port). */
  listens?: string[];
  /** Any other settings, by their dotted path. */
  options?: Record<string, string>;
}

/**
 * mongod runs with these settings. Reasons: not-running, failed (nothing changed since it did),
 * old-config (the file has them but mongod read it before), or missing (neither has them).
 */
export function mongodStartedWith(pg: Playground, k: number, want: MongodSettings = {}): Verdict {
  const s = sv(pg, k);
  const opts = queries.mongodOptions(s);
  const has = (o: Record<string, string>, listen: string[]) =>
    (want.replSetName === undefined || o['replication.replSetName'] === want.replSetName) &&
    Object.entries(want.options ?? {}).every(([path, value]) => o[path] === value) &&
    (want.listens ?? []).every(
      (a) => listen.includes(a) || listen.includes(`0.0.0.0:${a.split(':')[1]}`),
    );
  if (opts && has(opts, queries.mongodListens(s))) return ok;
  if (!opts) return no(queries.mongodFailed(pg, k) ? 'failed' : 'not-running');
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

/** Where a failed start leaves its reason: mongod logs to its file once it has read its settings. */
export const LOOK = ['systemctl status mongod', 'sudo tail /var/log/mongodb/mongod.log'];

/**
 * The way back to a mongod that starts, when its settings don't let it: a look at what is wrong,
 * then the package's own mongod.conf. rpm leaves a file that was changed alone, so the package
 * has to go first. The data stays.
 */
export function restore(c: HintContext, ...look: string[]): string[] {
  const { history } = c.pg.servers[c.server]!.shell;
  const looked = (line: string) => history.slice(-RECENT).includes(line);
  return [
    ...look.filter((line) => !looked(line)),
    ...c.cmd('restore-mongod-conf'),
    ...c.cmd('install-mongodb-org'),
  ];
}
/** How many lines back a look at the reason still counts. */
const RECENT = 5;

export const confText = (c: HintContext) =>
  sv(c.pg, c.server).fs.files['/etc/mongod.conf']?.content ?? '';

/** The sed command that adds a line to a section of mongod.conf, indented as the section is. */
export function addUnder(text: string, section: string, line: string): string {
  const indent = new RegExp(`^${section}:.*\\n([ \\t]+)`, 'm').exec(text)?.[1] ?? '  ';
  return `sudo sed -i 's/^${section}:/${section}:\\n${indent}${line}/' /etc/mongod.conf`;
}

/** Whether a check of mongod.conf can read it: if not, why, for configHint. */
export function readable(pg: Playground, k: number): Verdict {
  const conf = queries.mongodConfig(sv(pg, k));
  if (!conf) return no('no-file');
  return conf.ok ? ok : no(`config-error:${conf.stderr[0] ?? ''}`);
}

/** mongod.conf is missing or can't be read, so there is nothing to edit yet. */
export function configHint(c: HintContext): Hint | null {
  if (!queries.installed(sv(c.pg, c.server), 'mongodb-org-server')) {
    return {
      text: "MongoDB isn't installed here any more. Install it again:",
      type: c.cmd('install-mongodb-org'),
    };
  }
  if (c.why === 'no-file') {
    return {
      text: 'mongod.conf is gone. Remove the package and install it again, which brings the file back:',
      type: restore(c, 'ls /etc/mongod.conf'),
    };
  }
  if (!c.why.startsWith('config-error:')) return null;
  return {
    text: `mongod.conf has a mistake that stops mongod from starting (${c.why.slice(13)}). Look for it and fix it. If you can't, remove the package and install it again, which brings back the original file:`,
    type: restore(c, 'cat /etc/mongod.conf'),
  };
}

/** The way back to a running mongod and to mongosh, for a step that needs both. Null with both. */
export function startFirst(c: HintContext): Hint | null {
  const { pg, server: k } = c;
  if (!queries.installed(sv(pg, k), 'mongodb-mongosh')) {
    return {
      text: "MongoDB's packages aren't all here any more. Install them again, and start mongod:",
      type: [...c.cmd('install-mongodb-org'), ...c.cmd('start-mongod')],
    };
  }
  if (sv(pg, k).mongod) return null;
  const v = readable(pg, k);
  const broken = configHint({ ...c, why: v.ok ? '' : v.why });
  if (broken) return { ...broken, type: [...broken.type, ...c.cmd('start-mongod')] };
  return queries.mongodFailed(pg, k)
    ? {
        text: "mongod didn't start. Its status or the end of its log has the reason: fix that and start it again. If you can't, remove the package and install it again, which brings back the original mongod.conf:",
        type: [...restore(c, ...LOOK), ...c.cmd('start-mongod')],
      }
    : { text: 'mongod is stopped. Start it:', type: c.cmd('start-mongod') };
}

/** The set has a primary and at least `n` members that are primary or secondary. */
export function replSetHealthy(pg: Playground, name: string, n: number): Verdict {
  const set = queries.replicaSet(pg, name);
  if (!set) return no('not-initiated');
  if (set.members.length < n) return no('members');
  if (!set.primary) return no('no-primary');
  const healthy = set.members.filter((m) => m.state === 'PRIMARY' || m.state === 'SECONDARY');
  return healthy.length >= n ? ok : no('syncing');
}

/**
 * A command typed anywhere on a line, by its name or its full path, with sudo or without. The
 * command is a regular expression's source.
 */
export const typed = (command: string): RegExp =>
  new RegExp(
    `(?:^|[;&|(]\\s*)(?:sudo\\s+(?:-\\S+\\s+)*)?(?:(?:/usr)?/s?bin/)?${command}(?![\\w-])`,
  );

export const ranInShell =
  (command: string) =>
  (pg: Playground, k: number): Verdict =>
    queries.ranInShell(sv(pg, k), typed(command)) ? ok : no('not-run');

export const ranInMongosh =
  (re: RegExp) =>
  (pg: Playground, k: number): Verdict =>
    queries.ranInMongosh(sv(pg, k), re) ? ok : no('not-run');

export const all =
  (...checks: ((pg: Playground, k: number) => Verdict)[]) =>
  (pg: Playground, k: number): Verdict => {
    for (const c of checks) {
      const v = c(pg, k);
      if (!v.ok) return v;
    }
    return ok;
  };
