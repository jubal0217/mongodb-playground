import { ShellError } from '../mongosh/server';
import type { Obj, Value } from '../mongosh/value';
import { arr, asNumber, fromServer, getProp, isArr, isObj, obj } from '../mongosh/value';
import type { Playground, Server } from '../playground';
import { connect } from '../net';
import { resolve } from '../mongod/process';
import { nextRandom } from '../rng';
import type { Member, NodeRepl, ReplConfig, SetRuntime } from './set';
import {
  handOver,
  lastOp,
  majority,
  members,
  portOf,
  replLog,
  replSetName,
  running,
  sees,
  selfMember,
  serverFor,
  setsOf,
  stepDown,
  transition,
  voters,
} from './set';

/**
 * The replica set commands behind mongosh's rs helpers, with the documents and errors
 * mongod 9.0.9 gave on the recorded runs (fixtures/reference/replset-9.0.9).
 */

const err = (codeName: string, message: string) =>
  new ShellError('MongoServerError', message, codeName);
const invalid = (message: string) => err('InvalidReplicaSetConfig', message);

const ts = (ms: number, inc: number): Value => ({
  t: 'Timestamp',
  time: Math.floor(ms / 1000),
  inc,
});
const date = (ms: number): Value => ({ t: 'Date', ms });
const long = (n: number | string): Value => ({ t: 'Long', v: String(n) });
const opTime = (ms: number, inc: number, term: number): Value =>
  obj([
    ['ts', ts(ms, inc)],
    ['t', long(term)],
  ]);

/** The tail every command reply has on a replica set member. */
export function clusterTime(
  pg: Playground,
  set: SetRuntime | undefined,
  now: number,
): [string, Value][] {
  const op = set ? lastOp(pg, set, now) : { ms: now, inc: 1 };
  return [
    [
      '$clusterTime',
      obj([
        ['clusterTime', ts(op.ms, op.inc)],
        [
          'signature',
          obj([
            ['hash', { t: 'Binary', base64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAA=', sub: 0 }],
            ['keyId', long(0)],
          ]),
        ],
      ]),
    ],
    ['operationTime', ts(op.ms, op.inc)],
  ];
}

const okReply = (
  pg: Playground,
  set: SetRuntime | undefined,
  now: number,
  head: [string, Value][] = [],
): Obj => fromServer(obj([...head, ['ok', 1], ...clusterTime(pg, set, now)], true)) as Obj;

export const setOf = (pg: Playground, sv: Server): SetRuntime | undefined => {
  const name = sv.repl?.config?._id;
  return name ? setsOf(pg)[name] : undefined;
};

/** Reads a config document as given to rs.initiate() or rs.reconfig(). */
function readConfig(doc: Obj): { _id?: string; members?: Member[] } {
  const out: { _id?: string; members?: Member[] } = {};
  const id = getProp(doc, '_id');
  if (typeof id === 'string') out._id = id;
  const ms = getProp(doc, 'members');
  if (isArr(ms)) {
    out.members = ms.items.map((m) => {
      const o = isObj(m) ? m : obj([]);
      const num = (k: string, d: number) => asNumber(getProp(o, k)) ?? d;
      const host = getProp(o, 'host');
      return {
        _id: num('_id', -1),
        host: typeof host === 'string' ? (host.includes(':') ? host : `${host}:27017`) : '',
        priority: num('priority', 1),
        votes: num('votes', 1),
      };
    });
  }
  return out;
}

/** The checks mongod makes on a new config, in the order the recorded errors came. */
function validate(pg: Playground, sv: Server, c: { _id?: string; members?: Member[] }): Member[] {
  if (!c.members)
    throw invalid("BSON field 'ReplSetConfig.members' is missing but a required field");
  const ms = c.members;
  if (ms.length < 1 || ms.length > 50) {
    throw invalid(
      `Replica set configuration contains ${ms.length} members, but must have at least 1 and no more than  50`,
    );
  }
  for (let i = 0; i < ms.length; i++) {
    for (let j = i + 1; j < ms.length; j++) {
      if (ms[i]!._id === ms[j]!._id) {
        throw invalid(
          `Found two member configurations with same _id field, members.${i}._id == members.${j}._id == MemberId(${ms[i]!._id})`,
        );
      }
      if (ms[i]!.host === ms[j]!.host) {
        throw invalid(
          `Found two member configurations with same host field, members.${i}.host == members.${j}.host == ${ms[i]!.host}`,
        );
      }
    }
  }
  const local = ms.filter((m) => /^(localhost|127\.)/.test(m.host)).length;
  if (local && local !== ms.length) {
    throw invalid(
      `Either all host names in a replica set configuration must be localhost references, or none must be; found ${local} out of ${ms.length}`,
    );
  }
  void sv;
  void pg;
  return ms;
}

/** rs.initiate(): mongod's checks, the quorum check over the network, then the new set. */
export function initiate(pg: Playground, sv: Server, doc: Obj | undefined, now: number): Obj {
  const name = replSetName(sv)!;
  if (sv.repl?.config) throw err('AlreadyInitialized', 'already initialized');
  const port = sv.mongod!.port;
  const given = doc
    ? readConfig(doc)
    : { _id: name, members: [{ _id: 0, host: `${sv.hostname}:${port}`, priority: 1, votes: 1 }] };
  replLog(sv, now, 'REPL', 21356, 'conn5', 'replSetInitiate admin command received from client');
  if (given._id !== undefined && given._id !== name) {
    throw invalid(
      `Rejecting initiate with a set name that differs from command line set name, initiate set name: ${given._id}, command line set name: ${name}`,
    );
  }
  const ms = validate(pg, sv, given);
  const k = pg.servers.indexOf(sv);
  if (!ms.some((m) => serverFor(pg, sv, m.host) === k && portOf(m.host) === port)) {
    throw invalid(
      `No host described in new configuration with {version: 1, term: 0} for replica set ${name} maps to this node`,
    );
  }
  // The quorum check: every other member must answer as a node of this set, not yet in one.
  const failures: string[] = [];
  for (const m of ms) {
    const j = serverFor(pg, sv, m.host);
    if (j === k) continue;
    const hostName = m.host.replace(/:\d+$/, '');
    const ip = resolve(sv, hostName);
    if (ip === null || j === null) {
      failures.push(
        `${m.host} failed with Error connecting to ${m.host} :: caused by :: Could not find address for ${m.host}: SocketException: onInvoke :: caused by :: Host not found (authoritative)`,
      );
      continue;
    }
    const target = pg.servers[j]!;
    const outcome = connect(pg, sv, target, portOf(m.host));
    if (outcome !== 'ok') {
      // A drop wasn't recorded; mongod's connect then times out.
      const why = {
        refused: 'Connection refused',
        'no-route': 'No route to host',
        'net-unreach': 'Network is unreachable',
        timeout: 'Connection timed out',
      }[outcome];
      failures.push(
        `${m.host} failed with Error connecting to ${m.host} (${ip}:${portOf(m.host)}) :: caused by :: onInvoke :: caused by :: ${why}`,
      );
      continue;
    }
    const theirs = replSetName(target);
    if (theirs === undefined) {
      failures.push(`${m.host} failed with not running using replication`);
    } else if (theirs !== name) {
      throw err(
        'NewReplicaSetConfigurationIncompatible',
        `Our set name did not match that of the request target, requestTarget:${m.host}`,
      );
    } else if (target.repl?.config) {
      throw err(
        'NewReplicaSetConfigurationIncompatible',
        `Our config version of ${target.repl.config.version} is no larger than the version on ${m.host}, which is ${target.repl.config.version}`,
      );
    }
  }
  if (failures.length) {
    throw err(
      'NodeNotFound',
      `replSetInitiate quorum check failed because not all proposed set members responded affirmatively: ${failures.join(', ')}`,
    );
  }
  let hex = Math.floor(now / 1000)
    .toString(16)
    .padStart(8, '0');
  for (let i = 0; i < 16; i++) hex += Math.floor(nextRandom(pg) * 16).toString(16);
  const config: ReplConfig = { _id: name, version: 1, members: ms, replicaSetId: hex };
  const set: SetRuntime = {
    name,
    term: 0,
    primary: null,
    noPrimarySince: now,
    lostMajoritySince: null,
    initiatedAt: now,
    initiator: k,
    lastWrite: now,
    lastInc: 1,
    settled: now,
  };
  setsOf(pg)[name] = set;
  // The node that ran rs.initiate() finds no one to sync from: the others are still starting.
  replLog(sv, now + 2, 'REPL', 21357, 'ReplCoord-0', 'replSetInitiate config object parses ok', {
    numMembers: ms.length,
  });
  for (const m of ms) {
    const j = serverFor(pg, sv, m.host)!;
    const node = pg.servers[j]!;
    const r: NodeRepl = {
      config: structuredCopy(config),
      state: 'STARTUP2',
      since: now,
      counter: 0,
      frozenUntil: 0,
    };
    node.repl = r;
    const at = j === k ? now + 16 : now + 300;
    replLog(node, at, 'REPL', 21392, 'ReplCoord-1', 'New replica set config in use', {
      config: configJson(config, 0),
    });
    r.counter++;
    transition(node, at, 'STARTUP', 'STARTUP2');
    if (j === k) {
      r.noSyncSource = true;
      replLog(
        node,
        at,
        'REPL',
        4280512,
        'ReplCoord-1',
        'No initial sync required. Attempting to begin steady replication',
        {
          lastOpTime: { ts: { $timestamp: { t: Math.floor(now / 1000), i: 1 } }, t: -1 },
          isInitialSyncFlagSet: false,
        },
      );
      transition(node, at, 'STARTUP2', 'RECOVERING');
      transition(node, at + 4, 'RECOVERING', 'SECONDARY');
    } else r.syncUntil = now + 1350;
  }
  // With no config, mongod builds one from its own hostname and says so.
  const head: [string, Value][] = doc
    ? []
    : [
        ['info2', 'no configuration specified. Using a default configuration for the set'],
        ['me', `${sv.hostname}:${port}`],
      ];
  return okReply(pg, set, now, head);
}

const structuredCopy = (c: ReplConfig): ReplConfig => JSON.parse(JSON.stringify(c)) as ReplConfig;

function configJson(c: ReplConfig, term: number): unknown {
  return {
    _id: c._id,
    version: c.version,
    term,
    members: c.members.map((m) => ({
      _id: m._id,
      host: m.host,
      arbiterOnly: false,
      buildIndexes: true,
      hidden: false,
      priority: m.priority,
      tags: {},
      secondaryDelaySecs: 0,
      votes: m.votes,
    })),
  };
}

function memberDoc(m: Member): Obj {
  return obj([
    ['_id', m._id],
    ['host', m.host],
    ['arbiterOnly', false],
    ['buildIndexes', true],
    ['hidden', false],
    ['priority', m.priority],
    ['tags', obj([])],
    ['secondaryDelaySecs', long(0)],
    ['votes', m.votes],
  ]);
}

/** rs.conf(): the config as this member has it. */
export function conf(pg: Playground, sv: Server): Obj {
  const c = sv.repl!.config!;
  const set = setOf(pg, sv);
  return fromServer(
    obj(
      [
        ['_id', c._id],
        ['version', c.version],
        ['term', set?.term ?? 0],
        ['members', arr(c.members.map(memberDoc))],
        ['protocolVersion', long(1)],
        ['writeConcernMajorityJournalDefault', true],
        [
          'settings',
          obj([
            ['chainingAllowed', true],
            ['heartbeatIntervalMillis', 2000],
            ['heartbeatTimeoutSecs', 10],
            ['electionTimeoutMillis', 10000],
            ['catchUpTimeoutMillis', -1],
            ['catchUpTakeoverDelayMillis', 30000],
            ['getLastErrorModes', obj([])],
            [
              'getLastErrorDefaults',
              obj([
                ['w', 1],
                ['wtimeout', 0],
              ]),
            ],
            ['replicaSetId', { t: 'ObjectId', hex: c.replicaSetId }],
          ]),
        ],
      ],
      true,
    ),
  ) as Obj;
}

const STATE_NUM: Record<string, number> = {
  PRIMARY: 1,
  SECONDARY: 2,
  RECOVERING: 3,
  STARTUP2: 5,
  REMOVED: 10,
};

/** The state another member is in, as this one's heartbeats see it. */
function seenState(
  pg: Playground,
  set: SetRuntime,
  k: number,
  j: number,
  host: string,
): string | null {
  const other = pg.servers[j]!;
  if (!running(other, set.name) || !sees(pg, k, j, host)) return null;
  return other.repl!.state;
}

function heartbeatError(pg: Playground, k: number, j: number | null, host: string): string {
  const sv = pg.servers[k]!;
  const ip = resolve(sv, host.replace(/:\d+$/, ''));
  if (ip === null || j === null) {
    return `Error connecting to ${host} :: caused by :: Could not find address for ${host}: SocketException: onInvoke :: caused by :: Host not found (authoritative)`;
  }
  const outcome = connect(pg, sv, pg.servers[j]!, portOf(host));
  const why =
    outcome === 'no-route'
      ? 'No route to host'
      : outcome === 'timeout'
        ? 'Connection timed out'
        : 'Connection refused';
  return `Error connecting to ${host} (${ip}:${portOf(host)}) :: caused by :: onInvoke :: caused by :: ${why}`;
}

const secs = (ms: number) => Math.max(0, Math.floor(ms / 1000));

/** rs.status() on member `sv`. */
export function status(pg: Playground, sv: Server, now: number): Obj {
  const set = setOf(pg, sv)!;
  const c = sv.repl!.config!;
  const k = pg.servers.indexOf(sv);
  const me = selfMember(pg, sv, c)!;
  const op = lastOp(pg, set, now);
  const term = set.term;
  const isPrimary = set.primary === k;
  const syncOf = (node: Server): Member | null => {
    const j = node.repl?.syncFrom;
    return j === undefined ? null : (selfMember(pg, pg.servers[j]!, c) ?? null);
  };
  const sync = isPrimary ? null : syncOf(sv);
  const wall = op.ms;
  const opT = (t: number) => opTime(op.ms, op.inc, t);
  const stableMs = Math.floor((wall - 10000) / 1000) * 1000;
  const head: [string, Value][] = [
    ['set', set.name],
    ['date', date(now)],
    ['myState', STATE_NUM[sv.repl!.state] ?? 0],
    ['term', long(term)],
    ['syncSourceHost', sync?.host ?? ''],
    ['syncSourceId', sync?._id ?? -1],
    ['heartbeatIntervalMillis', long(2000)],
    ['majorityVoteCount', majority(c)],
    ['writeMajorityCount', majority(c)],
    ['votingMembersCount', voters(c).length],
    ['writableVotingMembersCount', voters(c).length],
    [
      'optimes',
      obj([
        ['lastCommittedOpTime', opT(term)],
        ['lastCommittedWallTime', date(wall)],
        ['readConcernMajorityOpTime', opT(term)],
        ['appliedOpTime', opT(term)],
        ['durableOpTime', opT(term)],
        ['writtenOpTime', opT(term)],
        ['lastAppliedWallTime', date(wall)],
        ['lastDurableWallTime', date(wall)],
        ['lastWrittenWallTime', date(wall)],
      ]),
    ],
    ['lastStableRecoveryTimestamp', ts(Math.max(set.initiatedAt, stableMs), 1)],
  ];
  const won = sv.repl!.won;
  if (won) {
    const prior: [string, Value][] =
      won.prior !== undefined ? [['priorPrimaryMemberId', won.prior]] : [];
    const at = won.lastOp;
    head.push([
      'electionCandidateMetrics',
      obj([
        ['lastElectionReason', won.reason],
        ['lastElectionDate', date(won.at + 1)],
        ['electionTerm', long(won.term)],
        ['lastCommittedOpTimeAtElection', opTime(at, 1, won.term - 1 || -1)],
        ['lastSeenWrittenOpTimeAtElection', opTime(at, 1, won.term - 1 || -1)],
        ['lastSeenOpTimeAtElection', opTime(at, 1, won.term - 1 || -1)],
        ['numVotesNeeded', majority(c)],
        ['priorityAtElection', me.priority],
        ['electionTimeoutMillis', long(10000)],
        ...prior,
        ['numCatchUpOps', long(0)],
        ['newTermStartDate', date(won.at + 15)],
        ['wMajorityWriteAvailabilityDate', date(won.at + 500)],
      ]),
    ]);
  }
  const vote = sv.repl!.vote;
  if (vote) {
    const v = opTime(vote.lastOp, 1, vote.term - 1 || -1);
    head.push([
      'electionParticipantMetrics',
      obj([
        ['votedForCandidate', true],
        ['electionTerm', long(vote.term)],
        ['lastVoteDate', date(vote.at)],
        ['electionCandidateMemberId', vote.candidate],
        ['voteReason', ''],
        ['lastWrittenOpTimeAtElection', v],
        ['maxWrittenOpTimeInSet', v],
        ['lastAppliedOpTimeAtElection', v],
        ['maxAppliedOpTimeInSet', v],
        ['priorityAtElection', me.priority],
      ]),
    ]);
  }
  const startedAt = sv.mongod!.started;
  const docs = c.members.map((m) => {
    const j = serverFor(pg, sv, m.host);
    const optimeDate = date(Math.floor(wall / 1000) * 1000);
    if (j === k) {
      const fields: [string, Value][] = [
        ['_id', m._id],
        ['name', m.host],
        ['health', 1],
        ['state', STATE_NUM[sv.repl!.state] ?? 0],
        ['stateStr', sv.repl!.state],
        ['uptime', secs(now - startedAt)],
        ['optime', opT(term)],
        ['optimeDate', optimeDate],
        ['optimeWritten', opT(term)],
        ['optimeWrittenDate', optimeDate],
        ['lastAppliedWallTime', date(wall)],
        ['lastDurableWallTime', date(wall)],
        ['lastWrittenWallTime', date(wall)],
        ['lastStableRecoveryTimestamp', ts(Math.max(set.initiatedAt, stableMs), 1)],
        ['syncSourceHost', sync?.host ?? ''],
        ['syncSourceId', sync?._id ?? -1],
        ['infoMessage', sv.repl!.noSyncSource ? 'Could not find member to sync from' : ''],
      ];
      if (isPrimary && won) {
        fields.push(
          ['electionTime', ts(won.at, 1)],
          ['electionDate', date(Math.floor(won.at / 1000) * 1000)],
        );
      }
      fields.push(
        ['configVersion', c.version],
        ['configTerm', term],
        ['self', true],
        ['lastHeartbeatMessage', ''],
      );
      return obj(fields);
    }
    const state = j === null ? null : seenState(pg, set, k, j, m.host);
    const hb = now - 1000 + ((m._id * 37) % 300);
    if (state === null) {
      const zero = opTime(0, 0, -1);
      const epoch = date(0);
      const unknown = j === null || resolve(sv, m.host.replace(/:\d+$/, '')) === null;
      return obj([
        ['_id', m._id],
        ['name', m.host],
        ['health', 0],
        ['state', 8],
        ['stateStr', '(not reachable/healthy)'],
        ['uptime', 0],
        ['optime', zero],
        ['optimeDurable', zero],
        ['optimeWritten', zero],
        ['optimeDate', epoch],
        ['optimeDurableDate', epoch],
        ['optimeWrittenDate', epoch],
        ['lastAppliedWallTime', date(wall)],
        ['lastDurableWallTime', date(wall)],
        ['lastWrittenWallTime', date(wall)],
        ...(unknown
          ? []
          : ([['lastStableRecoveryTimestamp', ts(Math.max(set.initiatedAt, stableMs), 1)]] as [
              string,
              Value,
            ][])),
        ['lastHeartbeat', date(hb)],
        ['lastHeartbeatRecv', date(hb - 2000)],
        ['pingMs', long(0)],
        ['lastHeartbeatMessage', heartbeatError(pg, k, j, m.host)],
        ['syncSourceHost', ''],
        ['syncSourceId', -1],
        ['infoMessage', ''],
        ['configVersion', unknown ? -1 : c.version],
        ['configTerm', unknown ? -1 : term],
      ]);
    }
    const other = pg.servers[j!]!;
    const otherPrimary = set.primary === j;
    const otherSync = otherPrimary ? null : syncOf(other);
    const fields: [string, Value][] = [
      ['_id', m._id],
      ['name', m.host],
      ['health', 1],
      ['state', STATE_NUM[state] ?? 0],
      ['stateStr', state],
      ['uptime', secs(now - Math.max(other.mongod!.started, startedAt, set.initiatedAt))],
      ['optime', opT(term)],
      ['optimeDurable', opT(term)],
      ['optimeWritten', opT(term)],
      ['optimeDate', optimeDate],
      ['optimeDurableDate', optimeDate],
      ['optimeWrittenDate', optimeDate],
      ['lastAppliedWallTime', date(wall)],
      ['lastDurableWallTime', date(wall)],
      ['lastWrittenWallTime', date(wall)],
      ['lastStableRecoveryTimestamp', ts(Math.max(set.initiatedAt, stableMs), 1)],
      ['lastHeartbeat', date(hb)],
      ['lastHeartbeatRecv', date(hb - 1000)],
      ['pingMs', long(0)],
      ['lastHeartbeatMessage', ''],
      ['syncSourceHost', otherSync?.host ?? ''],
      ['syncSourceId', otherSync?._id ?? -1],
      ['infoMessage', ''],
    ];
    const otherWon = other.repl!.won;
    if (otherPrimary && otherWon) {
      fields.push(
        ['electionTime', ts(otherWon.at, 1)],
        ['electionDate', date(Math.floor(otherWon.at / 1000) * 1000)],
      );
    }
    fields.push(['configVersion', c.version], ['configTerm', term]);
    return obj(fields);
  });
  return okReply(pg, set, now, [...head, ['members', arr(docs)]]);
}

/** hello on a member of an initiated set. */
export function memberHello(
  pg: Playground,
  sv: Server,
  now: number,
  conn: number,
  processId: string,
  legacy: boolean,
): Obj {
  const set = setOf(pg, sv)!;
  const c = sv.repl!.config!;
  const k = pg.servers.indexOf(sv);
  const op = lastOp(pg, set, now);
  const isPrimary = set.primary === k;
  const primary =
    set.primary !== null ? selfMember(pg, pg.servers[set.primary]!, c)?.host : undefined;
  const me = selfMember(pg, sv, c)!;
  const writable = legacy ? 'ismaster' : 'isWritablePrimary';
  const fields: [string, Value][] = [
    [
      'topologyVersion',
      obj([
        ['processId', { t: 'ObjectId', hex: processId }],
        ['counter', long(sv.repl!.counter)],
      ]),
    ],
    ['hosts', arr(c.members.map((m) => m.host))],
    ['setName', set.name],
    ['setVersion', c.version],
    [writable, isPrimary],
    ['secondary', sv.repl!.state === 'SECONDARY'],
  ];
  if (primary) fields.push(['primary', primary]);
  fields.push(['me', me.host]);
  if (isPrimary) {
    fields.push([
      'electionId',
      { t: 'ObjectId', hex: `7fffffff${set.term.toString(16).padStart(16, '0')}` },
    ]);
  }
  const opDate = date(Math.floor(op.ms / 1000) * 1000);
  fields.push(
    [
      'lastWrite',
      obj([
        ['opTime', opTime(op.ms, op.inc, set.term)],
        ['lastWriteDate', opDate],
        ['majorityOpTime', opTime(op.ms, op.inc, set.term)],
        ['majorityWriteDate', opDate],
      ]),
    ],
    ['maxBsonObjectSize', 16777216],
    ['maxMessageSizeBytes', 48000000],
    ['maxWriteBatchSize', 100000],
    ['localTime', date(now)],
    ['logicalSessionTimeoutMinutes', 30],
    ['connectionId', conn],
    ['minWireVersion', 0],
    ['maxWireVersion', 29],
    ['readOnly', false],
    ['ok', 1],
    ...clusterTime(pg, set, now),
  );
  const doc = obj(fields, true);
  if (legacy) {
    doc.keys.push('isWritablePrimary');
    doc.props.isWritablePrimary = isPrimary;
  }
  return fromServer(doc) as Obj;
}

/** Commands that only a primary takes. */
function needPrimary(pg: Playground, sv: Server, what: 'reconfig' | 'stepDown'): SetRuntime {
  const set = setOf(pg, sv)!;
  if (set.primary !== pg.servers.indexOf(sv)) {
    const state = sv.repl!.state === 'SECONDARY' ? 'SECONDARY' : sv.repl!.state;
    if (what === 'stepDown') throw err('NotWritablePrimary', "not primary so can't step down");
    throw err(
      'NotWritablePrimary',
      `New config is rejected :: caused by :: replSetReconfig should only be run on a writable PRIMARY. Current state ${state};`,
    );
  }
  return set;
}

/** Writes a new config version on every member the primary reaches. */
function applyConfig(
  pg: Playground,
  sv: Server,
  set: SetRuntime,
  next: ReplConfig,
  now: number,
): void {
  const k = pg.servers.indexOf(sv);
  replLog(sv, now, 'REPL', 21353, 'conn7', 'replSetReconfig admin command received from client');
  const removed = (sv.repl!.config!.members ?? []).filter(
    (m) => !next.members.some((n) => n.host === m.host),
  );
  for (const m of next.members) {
    const j = serverFor(pg, sv, m.host);
    if (j === null) continue;
    const node = pg.servers[j]!;
    if (j !== k && (!sees(pg, k, j, m.host) || replSetName(node) !== set.name)) continue;
    // A server that wasn't a member (new, or removed before) joins with an initial sync.
    const had = node.repl?.config && node.repl.state !== 'REMOVED' && j !== k;
    node.repl ??= { config: null, state: 'STARTUP2', since: now, counter: 0, frozenUntil: 0 };
    node.repl.config = JSON.parse(JSON.stringify(next)) as ReplConfig;
    node.repl.counter++;
    replLog(node, now + 8, 'REPL', 21392, 'ReplCoord-1', 'New replica set config in use', {
      config: configJson(next, set.term),
    });
    if (!had && node.mongod && j !== k) {
      transition(node, now + 300, 'STARTUP', 'STARTUP2');
      node.repl.syncUntil = now + 1350;
    }
  }
  for (const m of removed) {
    const j = serverFor(pg, sv, m.host);
    if (j === null || j === k) continue;
    const node = pg.servers[j]!;
    if (node.repl && running(node, set.name)) {
      node.repl.config = JSON.parse(JSON.stringify(next)) as ReplConfig;
      transition(node, now + 10, node.repl.state, 'REMOVED');
    }
  }
}

/** rs.reconfig(cfg): mongosh raises the version itself. */
export function reconfig(pg: Playground, sv: Server, doc: Obj, now: number): Obj {
  const set = needPrimary(pg, sv, 'reconfig');
  const c = sv.repl!.config!;
  const given = readConfig(doc);
  const ms = validate(pg, sv, given);
  if (given._id !== undefined && given._id !== set.name) {
    throw invalid(
      `New and old configurations differ in replica set name; old was ${set.name}, and new is ${given._id}`,
    );
  }
  const next: ReplConfig = {
    ...c,
    version: c.version + 1,
    members: ms.map((m) => {
      const old = c.members.find((x) => x.host === m.host);
      return old?.newlyAdded ? { ...m, newlyAdded: true } : m;
    }),
  };
  applyConfig(pg, sv, set, next, now);
  return okReply(pg, set, now);
}

/** rs.add(host or member document). */
export function add(pg: Playground, sv: Server, arg: Value, now: number): Obj {
  const set = needPrimary(pg, sv, 'reconfig');
  const c = sv.repl!.config!;
  let host: string | undefined;
  let extra: Partial<Member> = {};
  if (typeof arg === 'string') host = arg;
  else if (isObj(arg)) {
    const h = getProp(arg, 'host');
    if (typeof h === 'string') host = h;
    const p = asNumber(getProp(arg, 'priority'));
    const v = asNumber(getProp(arg, 'votes'));
    extra = { ...(p !== null ? { priority: p } : {}), ...(v !== null ? { votes: v } : {}) };
  }
  if (!host)
    throw new ShellError(
      'MongoshInvalidInputError',
      '[COMMON-10001] Expected first parameter to be a host-and-port string of document of host and port, but got undefined',
    );
  if (!host.includes(':')) host = `${host}:27017`;
  const dup = c.members.findIndex((m) => m.host === host);
  if (dup >= 0) {
    throw err(
      'NewReplicaSetConfigurationIncompatible',
      `Found two member configurations with same host field, members.${dup}.host == members.${c.members.length}.host == ${host}`,
    );
  }
  const id = Math.max(-1, ...c.members.map((m) => m._id)) + 1;
  const next: ReplConfig = {
    ...c,
    version: c.version + 1,
    members: [...c.members, { _id: id, host, priority: 1, votes: 1, ...extra, newlyAdded: true }],
  };
  applyConfig(pg, sv, set, next, now);
  return okReply(pg, set, now);
}

/** rs.remove(host): mongosh looks the member up itself, and quotes the config if it can't. */
export function remove(pg: Playground, sv: Server, host: string, now: number): Obj {
  const set = needPrimary(pg, sv, 'reconfig');
  const c = sv.repl!.config!;
  if (!c.members.some((m) => m.host === host)) {
    const json = c.members.map(
      (m) =>
        `{"_id":${m._id},"host":"${m.host}","arbiterOnly":false,"buildIndexes":true,"hidden":false,"priority":${m.priority},"tags":{},"secondaryDelaySecs":{"high":0,"low":0,"unsigned":false},"votes":${m.votes}}`,
    );
    throw new ShellError(
      'MongoshInvalidInputError',
      `[COMMON-10001] Couldn't find ${host} in [${json.join(',')}]. Is ${host} a member of this replset?`,
    );
  }
  applyConfig(
    pg,
    sv,
    set,
    { ...c, version: c.version + 1, members: c.members.filter((m) => m.host !== host) },
    now,
  );
  return okReply(pg, set, now);
}

/** rs.stepDown(): a secondary takes over at once; this node waits 60 s before standing again. */
export function stepDownCmd(pg: Playground, sv: Server, now: number, secsArg: number): Obj {
  const set = needPrimary(pg, sv, 'stepDown');
  const k = pg.servers.indexOf(sv);
  replLog(
    sv,
    now,
    'COMMAND',
    21579,
    'conn64',
    'Attempting to step down in response to replSetStepDown command',
  );
  const reply = okReply(pg, set, now);
  stepDown(pg, set, now + 4);
  sv.repl!.frozenUntil = now + secsArg * 1000;
  if (!handOver(pg, set, k, now + 4)) set.noPrimarySince = now;
  return reply;
}

/** rs.freeze(secs). */
export function freeze(pg: Playground, sv: Server, seconds: number, now: number): Obj {
  const set = setOf(pg, sv)!;
  if (set.primary === pg.servers.indexOf(sv)) {
    throw err(
      'NotSecondary',
      'cannot freeze node when primary or running for election. state: Primary',
    );
  }
  sv.repl!.frozenUntil = seconds > 0 ? now + seconds * 1000 : 0;
  return okReply(pg, set, now, seconds > 0 ? [] : [['info', 'unfreezing']]);
}

/** JavaScript's Date#toString() in UTC, which mongosh's replication info prints. */
function jsDate(ms: number): string {
  const d = new Date(ms);
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()];
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][
    d.getUTCMonth()
  ];
  const p = (n: number) => String(n).padStart(2, '0');
  return `${day} ${mon} ${p(d.getUTCDate())} ${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} GMT+0000 (Coordinated Universal Time)`;
}

/**
 * The oplog is 5% of the free disk space, at least 990 MB (the production notes' rule). The lab's
 * 20 GB disk gives the minimum.
 */
const OPLOG_MB = '990 MB';

/** rs.printReplicationInfo(): sections separated by ---, values quoted as print() shows strings in an array. */
export function replicationInfo(pg: Playground, sv: Server, now: number): string {
  const set = setOf(pg, sv)!;
  const first = set.initiatedAt;
  const last = lastOp(pg, set, now).ms;
  const span = secs(last - first);
  const rows: [string, string][] = [
    ['actual oplog size', OPLOG_MB],
    ['configured oplog size', OPLOG_MB],
    ['log length start to end', `${span} secs (${Math.round(span / 3600)} hrs)`],
    ['oplog first event time', jsDate(first)],
    ['oplog last event time', jsDate(last)],
    ['now', jsDate(now)],
  ];
  return rows.map(([k, v]) => `${k}\n'${v}'`).join('\n---\n');
}

/** rs.printSecondaryReplicationInfo(): each secondary and how far behind it is. */
export function secondaryInfo(pg: Playground, sv: Server, now: number): string {
  const set = setOf(pg, sv)!;
  const c = sv.repl!.config!;
  const last = lastOp(pg, set, now).ms;
  const k = pg.servers.indexOf(sv);
  return members(pg, set)
    .filter(
      (j) =>
        j !== set.primary &&
        (j === k ||
          seenState(pg, set, k, j, selfMember(pg, pg.servers[j]!, c)?.host ?? '') !== null),
    )
    .map((j) => {
      const host = selfMember(pg, pg.servers[j]!, c)!.host;
      return `source: ${host}\n{\n  syncedTo: '${jsDate(Math.floor(last / 1000) * 1000)}',\n  replLag: '0 secs (0 hrs) behind the primary '\n}`;
    })
    .join('\n---\n');
}

/** What `show dbs` lists on an initiated member, with the recorded sizes. */
export function databases(pg: Playground, sv: Server): [string, number][] {
  const set = setOf(pg, sv);
  const primary = set?.primary === pg.servers.indexOf(sv);
  return [
    ['admin', 48 * 1024],
    ['config', 76 * 1024],
    ['local', (primary ? 276 : 416) * 1024],
  ];
}
