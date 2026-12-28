import { optionsJson, resolve } from '../mongod/process';
import { connect, stillOpen } from '../net';
import type { Outcome } from '../net';
import type { Playground, Server } from '../playground';
import { nextRandom } from '../rng';
import type { Obj, Value } from './value';
import { arr, fromPlain, fromServer, obj } from './value';

/**
 * The server side of a mongosh session: reaching mongod through the lab's network, and the
 * documents mongod 9.0.9 sends back. Field order and values follow the recorded runs
 * (fixtures/reference/mongosh-2.14.3).
 */

export const MONGOSH_VERSION = '2.14.3';

/** An error as mongosh prints it: name, the server's code name, message, and what caused it. */
export class ShellError {
  constructor(
    public name: string,
    public message: string,
    public codeName?: string,
    public cause?: ShellError,
    /** What mongosh prints of the error's own fields at its prompt. */
    public details: string[] = [],
  ) {}
}

export interface Target {
  /** The host as the connection string has it, and the address it resolved to. */
  host: string;
  ip: string;
  port: number;
  /** The server with that address, or null when no lab server has it. */
  server: number | null;
  /** localhost or a 127.x.x.x address: the connection stays on the machine. */
  loopback: boolean;
  /** serverSelectionTimeoutMS: mongosh sets 2000 for localhost; the driver's default is 30000. */
  selectMs: number;
}

/** A 24-digit ObjectId: four bytes of time, then random bytes from the lab's seed. */
export function objectIdHex(pg: Playground, seconds: number): string {
  const time = Math.floor(seconds).toString(16).padStart(8, '0');
  let rest = '';
  for (let i = 0; i < 16; i++) rest += Math.floor(nextRandom(pg) * 16).toString(16);
  return time + rest;
}

/** The process ID in mongod's topologyVersion, made from its start time and PID. */
export function processId(run: NonNullable<Server['mongod']>): string {
  let h = (run.pid * 2654435761) >>> 0;
  let rest = '';
  for (let i = 0; i < 16; i++) {
    h = (Math.imul(h ^ (h >>> 15), 2246822507) + i) >>> 0;
    rest += (h & 15).toString(16);
  }
  return (
    Math.floor(run.started / 1000)
      .toString(16)
      .padStart(8, '0') + rest
  );
}

const isIp = (s: string) => /^\d+\.\d+\.\d+\.\d+$/.test(s);

/** Resolves the host on the client, as the driver does through getaddrinfo. */
export function resolveTarget(
  pg: Playground,
  client: Server,
  host: string,
  port: number,
  selectMs: number,
): Target | ShellError {
  const loopback = host === 'localhost' || /^127\./.test(host);
  const ip = loopback ? '127.0.0.1' : isIp(host) ? host : resolve(client, host);
  if (ip === null) return new ShellError('MongoNetworkError', `getaddrinfo ENOTFOUND ${host}`);
  const self = pg.servers.indexOf(client);
  const index = loopback || ip === client.ip ? self : pg.servers.findIndex((s) => s.ip === ip);
  return { host, ip, port, server: index >= 0 ? index : null, loopback, selectMs };
}

const ERRNO: Record<Exclude<Outcome, 'ok' | 'timeout'>, string> = {
  refused: 'ECONNREFUSED',
  'no-route': 'EHOSTUNREACH',
  'net-unreach': 'ENETUNREACH',
};

/** What a new connection meets, and the lab server at the target's address. */
export function dial(
  pg: Playground,
  client: Server,
  t: Target,
): { outcome: Outcome; server: Server | null } {
  if (t.server === null) return { outcome: 'no-route', server: null };
  const server = pg.servers[t.server]!;
  return { outcome: connect(pg, client, server, t.port, t.loopback), server };
}

/**
 * The first connection, when mongosh starts. A refused connection fails at once; the others wait
 * out server selection: 30 s to another server, as recorded for a firewall reject and a drop.
 */
export function startError(t: Target, outcome: Outcome): { error: ShellError; wait: number } {
  const addr = `${t.ip}:${t.port}`;
  if (outcome === 'refused') {
    return { error: new ShellError('MongoNetworkError', `connect ECONNREFUSED ${addr}`), wait: 0 };
  }
  const wait = t.selectMs / 1000;
  if (outcome === 'timeout') {
    return {
      error: new ShellError(
        'MongoServerSelectionError',
        `Server selection timed out after ${t.selectMs} ms`,
      ),
      wait,
    };
  }
  // ENETUNREACH wasn't recorded; it takes the same path as EHOSTUNREACH in the driver.
  const errno = ERRNO[outcome as keyof typeof ERRNO];
  return {
    error: new ShellError('MongoServerSelectionError', `connect ${errno} ${addr}`),
    wait,
  };
}

/**
 * A command in an open session that needs a new connection (mongod restarted or stopped, or
 * the old one broke). As recorded: refused and unreachable come back as a chain of three errors
 * after server selection gives up; a drop as a connect timeout.
 */
export function reconnectError(t: Target, outcome: Outcome): { error: ShellError; wait: number } {
  const addr = `${t.ip}:${t.port}`;
  const wait = t.selectMs / 1000;
  if (outcome === 'timeout') {
    const ms = t.selectMs + 3;
    const msg = `Socket 'connect' timed out after ${ms}ms (connectTimeoutMS: 30000)`;
    return {
      error: new ShellError(
        'MongoServerSelectionError',
        msg,
        undefined,
        new ShellError('MongoNetworkTimeoutError', msg),
      ),
      wait,
    };
  }
  const errno = ERRNO[outcome as keyof typeof ERRNO];
  const msg = `connect ${errno} ${addr}`;
  return {
    error: new ShellError(
      'MongoServerSelectionError',
      msg,
      undefined,
      new ShellError('MongoNetworkError', msg, undefined, new ShellError('Error', msg)),
    ),
    wait,
  };
}

/** An open connection cut by a direct DROP rule (44 s, as recorded) or by panic mode. */
export function cutError(t: Target): { error: ShellError; wait: number } {
  return {
    error: new ShellError(
      'PoolClearedOnNetworkError',
      `Connection to ${t.host}:${t.port} interrupted due to server monitor timeout`,
      undefined,
      new ShellError(
        'MongoNetworkTimeoutError',
        `connection <monitor> to ${t.ip}:${t.port} timed out`,
      ),
    ),
    wait: 44,
  };
}

export const openOutcome = (pg: Playground, client: Server, server: Server, t: Target): Outcome =>
  t.loopback ? 'ok' : stillOpen(pg, client, server, t.port);

/** The version mongod reports: the installed mongodb-org-server, else the lab's 9.0.9. */
export function serverVersion(server: Server): string {
  const evr = server.rpm['mongodb-org-server']?.evr;
  return evr ? evr.replace(/^\d+:/, '').replace(/-.*/, '') : '9.0.9';
}

const replSetName = (server: Server): string | undefined =>
  server.mongod?.options['replication.replSetName'];

export const replicationOn = (server: Server): boolean => replSetName(server) !== undefined;

/** A new connection to mongod: it numbers them from 1. */
export function accept(server: Server): number {
  const run = server.mongod!;
  run.connections = (run.connections ?? 0) + 1;
  return run.connections;
}

/** `hello` (and the older `isMaster`) from a standalone mongod or one waiting for rs.initiate(). */
export function hello(server: Server, nowMs: number, conn: number, legacy: boolean): Obj {
  const run = server.mongod!;
  const writable = legacy ? 'ismaster' : 'isWritablePrimary';
  const topology: [string, Value] = [
    'topologyVersion',
    obj([
      ['processId', { t: 'ObjectId', hex: processId(run) }],
      ['counter', { t: 'Long', v: '0' }],
    ]),
  ];
  const head: [string, Value][] = replicationOn(server)
    ? [
        topology,
        [writable, false],
        ['secondary', false],
        ['info', 'Does not have a valid replica set config'],
        ['isreplicaset', true],
      ]
    : [[writable, true], topology];
  const doc = obj(
    [
      ...head,
      ['maxBsonObjectSize', 16777216],
      ['maxMessageSizeBytes', 48000000],
      ['maxWriteBatchSize', 100000],
      ['localTime', { t: 'Date', ms: nowMs }],
      ['logicalSessionTimeoutMinutes', 30],
      ['connectionId', conn],
      ['minWireVersion', 0],
      ['maxWireVersion', 29],
      ['readOnly', false],
      ['ok', 1],
    ],
    true,
  );
  // mongosh adds the modern field to isMaster's answer.
  if (legacy) doc.keys.push('isWritablePrimary');
  if (legacy) doc.props.isWritablePrimary = !replicationOn(server);
  return fromServer(doc) as Obj;
}

/** getCmdLineOpts: how systemd started mongod, and the settings it read. */
export function cmdLineOpts(server: Server): Obj {
  const run = server.mongod!;
  const parsed = JSON.parse(optionsJson(new Map(Object.entries(run.options)))) as unknown;
  return obj(
    [
      ['argv', arr(['/usr/bin/mongod', '-f', '/etc/mongod.conf'], true)],
      ['parsed', fromPlain(parsed, true)],
      ['ok', 1],
    ],
    true,
  );
}

/** Databases a fresh standalone has after the first session, with their recorded sizes. */
export const DATABASES: [string, number][] = [
  ['admin', 8192],
  ['config', 12288],
  ['local', 8192],
];

export const noReplication = (initiate = false): ShellError =>
  new ShellError(
    'MongoServerError',
    initiate ? 'This node was not started with replication enabled.' : 'not running with --replSet',
    'NoReplicationEnabled',
  );

export const notYetInitialized = (): ShellError =>
  new ShellError('MongoServerError', 'no replset config has been received', 'NotYetInitialized');

export const notPrimaryOrSecondary = (): ShellError =>
  new ShellError(
    'MongoServerError',
    'node is not in primary or recovering state',
    'NotPrimaryOrSecondary',
  );
