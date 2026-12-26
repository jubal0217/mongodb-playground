import { connect } from '../net';
import { resolve } from '../mongod/process';
import type { Playground, Server } from '../playground';

/**
 * A replica set on the lab's servers, as mongod 9.0.9 ran one on RHEL 9.8
 * (fixtures/reference/replset-9.0.9). Times are lab milliseconds since 1970.
 *
 * Recorded timeline: after rs.initiate() the node that ran it is SECONDARY at once and the others
 * are in STARTUP2 0.3 s later and SECONDARY after a 1-second initial sync. The first election comes
 * after the 10-second election timeout plus a random offset (0.9 s on the recorded run). A primary
 * that is stopped or stepped down hands over at once; a primary that can't see a majority gives up
 * at its next heartbeat, about 2.7 s later. Stopping any member takes 15 s of quiesce.
 */

export interface Member {
  _id: number;
  host: string;
  priority: number;
  votes: number;
  /** Added with rs.add() and not caught up yet: it has no vote until then. */
  newlyAdded?: boolean;
}

export interface ReplConfig {
  _id: string;
  version: number;
  members: Member[];
  replicaSetId: string;
}

export type MemberState = 'STARTUP2' | 'RECOVERING' | 'SECONDARY' | 'PRIMARY' | 'REMOVED';

/** One server's replication config and state. It outlasts a mongod restart. */
export interface NodeRepl {
  config: ReplConfig | null;
  state: MemberState;
  /** When it went into its state. */
  since: number;
  /** STARTUP2 ends then. */
  syncUntil?: number;
  /** topologyVersion's counter: state and config changes since mongod started. */
  counter: number;
  /** rs.freeze() or rs.stepDown(): it doesn't stand for election before this. */
  frozenUntil: number;
  /** The last election it voted in. */
  vote?: { term: number; at: number; candidate: number; lastOp: number };
  /** Its last sync source search found none: rs.status() says so on its own entry. */
  noSyncSource?: boolean;
  /** The server it syncs from. Chaining is allowed, so it stays with one while it can. */
  syncFrom?: number;
  /** The election it won, while it is primary. */
  won?: { term: number; at: number; reason: string; prior?: number; lastOp: number };
}

export interface SetRuntime {
  name: string;
  term: number;
  primary: number | null;
  /** The election timer runs from here while there is no primary. */
  noPrimarySince: number | null;
  /** The primary stopped seeing a majority then. */
  lostMajoritySince: number | null;
  initiatedAt: number;
  initiator: number;
  /** The last oplog write that wasn't a periodic no-op, and its increment. */
  lastWrite: number;
  lastInc: number;
  /** Last time the set was brought up to date. */
  settled: number;
  /** When the last member to stop finished its quiesce: until then it still answered heartbeats. */
  departed?: number;
}

export const ELECTION_TIMEOUT = 10000;
export const QUIESCE_MS = 15000;
const RELINQUISH_MS = 2700;
const NOOP_MS = 10000;

export const replSetName = (sv: Server): string | undefined =>
  sv.mongod?.options['replication.replSetName'];

export const setsOf = (pg: Playground): Record<string, SetRuntime> => (pg.replsets ??= {});

/** The index of the lab server a host string names, or null if none answers to it. */
export function serverFor(pg: Playground, from: Server, host: string): number | null {
  const name = host.replace(/:\d+$/, '');
  if (name === 'localhost' || /^127\./.test(name)) return pg.servers.indexOf(from);
  const ip = resolve(from, name);
  if (ip === null) return null;
  const k = pg.servers.findIndex((s) => s.ip === ip);
  return k >= 0 ? k : null;
}

export const portOf = (host: string): number => Number(/:(\d+)$/.exec(host)?.[1] ?? 27017);

/** The config member that is this server, by its hostname or address. */
export function selfMember(pg: Playground, sv: Server, config: ReplConfig): Member | undefined {
  const k = pg.servers.indexOf(sv);
  return config.members.find((m) => serverFor(pg, sv, m.host) === k);
}

/** A member mongod is running on with this set's name and config. */
export function running(sv: Server, set: string): boolean {
  return !!sv.mongod && replSetName(sv) === set && !!sv.repl?.config;
}

/** Whether `a` gets heartbeats through to `b`: name, firewall, bindIp, mongod. */
export function sees(pg: Playground, a: number, b: number, host: string): boolean {
  if (a === b) return true;
  const from = pg.servers[a]!;
  const to = pg.servers[b]!;
  if (serverFor(pg, from, host) !== b) return false;
  return connect(pg, from, to, portOf(host)) === 'ok';
}

export const voters = (c: ReplConfig): Member[] =>
  c.members.filter((m) => m.votes > 0 && !m.newlyAdded);

export const majority = (c: ReplConfig): number => Math.floor(voters(c).length / 2) + 1;

/** Voting members node `k` can reach, counting itself. */
export function visibleVoters(pg: Playground, set: SetRuntime, k: number): number {
  const sv = pg.servers[k]!;
  const config = sv.repl?.config;
  if (!config || !running(sv, set.name)) return 0;
  return voters(config).filter((m) => {
    const j = serverFor(pg, sv, m.host);
    return j !== null && running(pg.servers[j]!, set.name) && sees(pg, k, j, m.host);
  }).length;
}

/** The latest oplog entry: the last real write, or the no-op a primary writes every 10 s. */
export function lastOp(pg: Playground, set: SetRuntime, now: number): { ms: number; inc: number } {
  if (set.primary === null) return { ms: set.lastWrite, inc: set.lastInc };
  const won = pg.servers[set.primary]!.repl?.won;
  const from = Math.max(set.lastWrite, won?.at ?? 0);
  const k = Math.floor((now - from) / NOOP_MS);
  return k > 0 ? { ms: from + k * NOOP_MS + 5, inc: 1 } : { ms: set.lastWrite, inc: set.lastInc };
}

/**
 * The election timer's random offset (up to 15% of the timeout in mongod). The recorded runs drew
 * 0.82 to 1.05 s; the lab uses 0.9 s every time, so the same steps give the same elections.
 */
const OFFSET_MS = 900;

const iso = (ms: number) => new Date(ms).toISOString().replace('Z', '+00:00');

/** Adds a line to the server's mongod.log, when mongod logs to a file. */
export function replLog(
  sv: Server,
  ms: number,
  c: 'REPL' | 'ELECTION' | 'INITSYNC' | 'COMMAND',
  id: number,
  ctx: string,
  msg: string,
  attr?: Record<string, unknown>,
): void {
  const path = sv.mongod?.options['systemLog.path'];
  if (!path || sv.mongod?.options['systemLog.destination'] !== 'file') return;
  const f = sv.fs.files[path];
  if (!f) return;
  const comp = `"c":"${c}",`.padEnd(15);
  const idf = `"id":${id},`.padEnd(14);
  f.content += `{"t":{"$date":"${iso(ms)}"},"s":"I",  ${comp} ${idf}"ctx":"${ctx}","msg":"${msg}"${attr ? `,"attr":${JSON.stringify(attr)}` : ''}}\n`;
  delete f.size;
}

export function transition(sv: Server, ms: number, from: string, to: MemberState): void {
  replLog(sv, ms, 'REPL', 21358, 'ReplCoord-1', 'Replica set state transition', {
    newState: to,
    oldState: from,
  });
  const r = sv.repl!;
  r.state = to;
  r.since = ms;
  r.counter++;
}

/** Electable now: running, caught up, a voter with priority, not frozen, sees a majority. */
function electable(pg: Playground, set: SetRuntime, k: number, at: number): boolean {
  const sv = pg.servers[k]!;
  const r = sv.repl;
  if (!r?.config || !running(sv, set.name) || r.state !== 'SECONDARY' || r.frozenUntil > at) {
    return false;
  }
  const me = selfMember(pg, sv, r.config);
  if (!me || me.priority <= 0 || me.votes <= 0 || me.newlyAdded) return false;
  return visibleVoters(pg, set, k) >= majority(r.config);
}

function priorityOf(pg: Playground, k: number): number {
  const sv = pg.servers[k]!;
  return selfMember(pg, sv, sv.repl!.config!)?.priority ?? 0;
}

/** The member that wins: highest priority, then the one that ran rs.initiate(), then by order. */
function pick(pg: Playground, set: SetRuntime, ks: number[]): number {
  return [...ks].sort(
    (a, b) =>
      priorityOf(pg, b) - priorityOf(pg, a) ||
      Number(b === set.initiator) - Number(a === set.initiator) ||
      a - b,
  )[0]!;
}

/** Members of the set (by server index) mongod runs on. */
export function members(pg: Playground, set: SetRuntime): number[] {
  return pg.servers.flatMap((sv, k) => (running(sv, set.name) ? [k] : []));
}

export function elect(
  pg: Playground,
  set: SetRuntime,
  k: number,
  at: number,
  reason: 'electionTimeout' | 'stepUpRequestSkipDryRun' | 'priorityTakeover',
  prior?: number,
  leaving?: number,
): void {
  const sv = pg.servers[k]!;
  const before = lastOp(pg, set, at);
  set.term++;
  if (reason === 'electionTimeout') {
    replLog(
      sv,
      at,
      'ELECTION',
      4615652,
      'ReplCoord-1',
      "Starting an election, since we've seen no PRIMARY in election timeout period",
      { electionTimeoutPeriodMillis: ELECTION_TIMEOUT },
    );
  } else if (reason === 'stepUpRequestSkipDryRun') {
    replLog(sv, at, 'ELECTION', 4615661, 'conn7', 'Starting an election due to step up request');
  }
  const won = at + 3;
  replLog(sv, won, 'ELECTION', 21450, 'ReplCoord-1', 'Election succeeded, assuming primary role', {
    term: set.term,
  });
  transition(sv, won, 'SECONDARY', 'PRIMARY');
  // The new term goes into the config too: another topology change on the primary.
  sv.repl!.counter++;
  replLog(
    sv,
    won + 20,
    'REPL',
    21331,
    'OplogApplier-0',
    'Transition to primary complete; database writes are now permitted',
    { term: set.term },
  );
  sv.repl!.won = { term: set.term, at, reason, prior, lastOp: before.ms };
  for (const j of members(pg, set)) {
    if (j === k || j === leaving) continue;
    const other = pg.servers[j]!;
    const host = selfMember(pg, other, other.repl!.config!)?.host;
    if (host && sees(pg, k, j, host)) {
      other.repl!.vote = {
        term: set.term,
        at: won - 1,
        candidate: selfMember(pg, sv, sv.repl!.config!)!._id,
        lastOp: before.ms,
      };
    }
  }
  set.primary = k;
  set.noPrimarySince = null;
  set.lostMajoritySince = null;
  set.lastWrite = at + 35;
  set.lastInc = set.term === 1 ? 17 : 1;
}

export function stepDown(pg: Playground, set: SetRuntime, at: number): void {
  if (set.primary === null) return;
  const sv = pg.servers[set.primary]!;
  if (sv.repl?.state === 'PRIMARY') transition(sv, at, 'PRIMARY', 'SECONDARY');
  if (sv.repl) delete sv.repl.won;
  set.lastWrite = lastOp(pg, set, at).ms;
  set.lastInc = 1;
  set.primary = null;
  set.noPrimarySince = at;
  set.lostMajoritySince = null;
}

/** A step up right away, as a stopping or stepping-down primary asks for. */
export function handOver(pg: Playground, set: SetRuntime, from: number, at: number): boolean {
  const prior = selfMember(pg, pg.servers[from]!, pg.servers[from]!.repl!.config!)?._id;
  const ks = members(pg, set).filter((k) => k !== from && electable(pg, set, k, at));
  if (!ks.length) return false;
  elect(pg, set, pick(pg, set, ks), at + 5, 'stepUpRequestSkipDryRun', prior, from);
  return true;
}

/** Brings every set up to `now`: syncs that finish, majorities lost, elections. */
export function settle(pg: Playground, now: number): void {
  for (const set of Object.values(pg.replsets ?? {})) {
    for (const k of members(pg, set)) {
      const r = pg.servers[k]!.repl!;
      if (r.state === 'STARTUP2' && r.syncUntil !== undefined && r.syncUntil <= now) {
        const sv = pg.servers[k]!;
        replLog(sv, r.syncUntil, 'INITSYNC', 21163, 'ReplCoordExtern-0', 'Initial sync done', {
          durationSeconds: 1,
        });
        transition(sv, r.syncUntil, 'STARTUP2', 'RECOVERING');
        transition(sv, r.syncUntil + 1, 'RECOVERING', 'SECONDARY');
        delete r.syncUntil;
        const me = selfMember(pg, sv, r.config!);
        if (me?.newlyAdded) {
          // The primary drops the field once the member has caught up: a new config version.
          for (const j of members(pg, set)) {
            const c = pg.servers[j]!.repl!.config!;
            const m = c.members.find((x) => x.host === me.host);
            if (m) delete m.newlyAdded;
            c.version++;
          }
        }
      }
    }
    if (set.primary !== null) {
      const p = set.primary;
      const sv = pg.servers[p]!;
      if (!running(sv, set.name)) {
        set.primary = null;
        set.noPrimarySince = Math.max(set.settled, set.departed ?? 0);
      } else if (visibleVoters(pg, set, p) < majority(sv.repl!.config!)) {
        set.lostMajoritySince ??= Math.max(set.settled, set.departed ?? 0);
        const at = set.lostMajoritySince + RELINQUISH_MS;
        if (at <= now) {
          replLog(
            sv,
            at,
            'REPL',
            21809,
            'ReplCoord-5',
            "Can't see a majority of the set, relinquishing primary",
          );
          stepDown(pg, set, at);
        }
      } else set.lostMajoritySince = null;
    }
    const alone = members(pg, set).find((k) => pg.servers[k]!.repl!.config!.members.length === 1);
    if (set.primary === null && alone !== undefined) {
      // A set of one waits for nobody: it stands for election as soon as it is a secondary, as
      // recorded in initiate-alone.txt.
      const at = pg.servers[alone]!.repl!.since + 1;
      if (at <= now && electable(pg, set, alone, at)) elect(pg, set, alone, at, 'electionTimeout');
    } else if (set.primary === null && set.noPrimarySince !== null) {
      let at = set.noPrimarySince;
      for (let cycle = 0; cycle < 1000; cycle++) {
        at += ELECTION_TIMEOUT + OFFSET_MS;
        if (at > now) break;
        const ks = members(pg, set).filter((k) => electable(pg, set, k, at));
        if (ks.length) {
          elect(pg, set, pick(pg, set, ks), at, 'electionTimeout');
          break;
        }
        set.noPrimarySince = at;
      }
    }
    // Secondaries sync from the member they had while it still answers, else from the primary.
    for (const k of members(pg, set)) {
      const r = pg.servers[k]!.repl!;
      if (r.state !== 'SECONDARY') {
        delete r.syncFrom;
        continue;
      }
      const ok = (j: number | null | undefined): j is number => {
        if (j === null || j === undefined || j === k) return false;
        const other = pg.servers[j]!;
        const host = other.repl?.config ? selfMember(pg, other, r.config!)?.host : undefined;
        const st = other.repl?.state;
        return (
          !!host &&
          running(other, set.name) &&
          (st === 'PRIMARY' || st === 'SECONDARY') &&
          sees(pg, k, j, host)
        );
      };
      if (!ok(r.syncFrom)) r.syncFrom = ok(set.primary) ? set.primary : undefined;
      r.noSyncSource = r.syncFrom === undefined;
    }
    set.settled = Math.max(set.settled, now);
  }
}

/** mongod stops on a member: a primary hands over first. Returns the quiesce in ms, or 0. */
export function onStop(pg: Playground, sv: Server, at: number): number {
  const name = replSetName(sv);
  const r = sv.repl;
  if (!name || !r?.config) return 0;
  const set = setsOf(pg)[name];
  const k = pg.servers.indexOf(sv);
  replLog(sv, at, 'REPL', 4695102, 'SignalHandler', 'Entering quiesce mode for shutdown', {
    quiesceTimeMillis: QUIESCE_MS - 1,
  });
  if (set && set.primary === k) {
    stepDown(pg, set, at);
    handOver(pg, set, k, at);
  }
  replLog(
    sv,
    at + QUIESCE_MS - 1,
    'REPL',
    4695103,
    'SignalHandler',
    'Exiting quiesce mode for shutdown',
  );
  if (set) set.departed = at + QUIESCE_MS;
  return QUIESCE_MS;
}

/** mongod starts on a server that has a config: a secondary again, or REMOVED if not listed. */
export function onStart(pg: Playground, sv: Server, at: number): void {
  const r = sv.repl;
  if (!r?.config || replSetName(sv) !== r.config._id) return;
  r.counter = 0;
  r.frozenUntil = 0;
  delete r.won;
  delete r.vote;
  const me = selfMember(pg, sv, r.config);
  if (!me) {
    r.state = 'REMOVED';
    r.since = at;
    return;
  }
  transition(sv, at + 1, 'STARTUP', 'STARTUP2');
  transition(sv, at + 1, 'STARTUP2', 'RECOVERING');
  transition(sv, at + 3, 'RECOVERING', 'SECONDARY');
  const set = setsOf(pg)[r.config._id];
  if (set && set.primary === null && set.noPrimarySince === null) set.noPrimarySince = at;
}
