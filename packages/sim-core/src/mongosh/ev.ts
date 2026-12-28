import type { Action, Right } from '../mongod/auth';
import { access } from '../mongod/auth';
import { mongodLog } from '../mongod/log';
import { randomUuid } from '../mongod/store';
import { connect } from '../net';
import type { Playground, Server } from '../playground';
import { setsOf } from '../replset/set';
import type { LineKind, Session } from '../shell/run';
import { now } from '../time';
import type { MongoshSession } from './repl';
import {
  accept,
  cutError,
  dial,
  objectIdHex,
  openOutcome,
  reconnectError,
  ShellError,
} from './server';
import type { Obj, Value } from './value';
import { isArr, isObj, isUndef, obj } from './value';

/** What a command typed in mongosh works with, and the errors every part of mongosh gives. */
export interface Ev {
  s: Session;
  pg: Playground;
  client: Server;
  sess: MongoshSession;
  interactive: boolean;
  src: string;
  write(text: string, kind?: LineKind): void;
  info(text: string): void;
  exit: number | null;
  /** What was typed at passwordPrompt()'s question, for the statement that asked. */
  password?: string;
}

export const typeError = (message: string) => new ShellError('TypeError', message);
export const invalidInput = (message: string) =>
  new ShellError('MongoshInvalidInputError', `[COMMON-10001] ${message}`);
export const missingArg = (where: string, at = 0) =>
  invalidInput(`Missing required argument at position ${at} (${where})`);
export const noDb = () =>
  new ShellError('MongoshInvalidInputError', '[SHAPI-10004] No connected database');
export const serverError = (message: string, codeName?: string) =>
  new ShellError('MongoServerError', message, codeName);

/** A result the lab already answered with a dim line: nothing more to print. */
export const SKIP: Value = { t: 'undefined' };

/** Calls the lab leaves to later lessons: one dim line instead of a made-up answer. */
export function notActedOut(ev: Ev, what: string): Value {
  ev.info(`(the lab doesn't act out ${what} yet)`);
  return SKIP;
}

/**
 * A new ObjectId: the time, five random bytes that are the program's own, and three bytes that
 * count up.
 */
export function newId(ev: Ev): string {
  const last = ev.sess.lastId;
  const time = now(ev.pg);
  const hex = objectIdHex(ev.pg, time);
  const end = last ? (BigInt(`0x${last}`) + 1n).toString(16).padStart(16, '0') : hex.slice(8);
  ev.sess.lastId = end;
  return hex.slice(0, 8) + end;
}

export const nowMs = (ev: Ev) => now(ev.pg) * 1000;

/** The server for a command, over the open connection or a new one. Throws when neither works. */
export function reach(ev: Ev): Server {
  const { sess, pg, client } = ev;
  const t = sess.target;
  if (!t) throw noDb();
  if (sess.rs) {
    // A replica set connection string: the driver finds the primary, wherever it is now.
    const k = setsOf(pg)[sess.rs]?.primary ?? null;
    const primary = k !== null ? pg.servers[k]! : null;
    if (primary?.mongod && connect(pg, client, primary, t.port) === 'ok') {
      if (sess.pid !== primary.mongod.pid) {
        accept(primary);
        sess.conn = accept(primary);
        sess.pid = primary.mongod.pid;
      }
      return primary;
    }
    pg.clock += t.selectMs / 1000;
    throw new ShellError(
      'MongoServerSelectionError',
      `Server selection timed out after ${t.selectMs} ms`,
    );
  }
  const server = t.server !== null ? pg.servers[t.server]! : null;
  if (server && sess.pid !== null && server.mongod?.pid === sess.pid) {
    if (openOutcome(pg, client, server, t) === 'ok') return server;
    sess.pid = null;
    const { error, wait } = cutError(t);
    pg.clock += wait;
    throw error;
  }
  sess.pid = null;
  const d = dial(pg, client, t);
  if (d.outcome === 'ok' && d.server?.mongod) {
    accept(d.server);
    sess.conn = accept(d.server);
    sess.pid = d.server.mongod.pid;
    return d.server;
  }
  const { error, wait } = reconnectError(t, d.outcome === 'ok' ? 'refused' : d.outcome);
  pg.clock += wait;
  throw error;
}

/** A command document as mongod writes it in its messages. */
export function commandText(v: Value): string {
  if (typeof v === 'string') return JSON.stringify(v);
  if (isObj(v))
    return v.keys.length
      ? `{ ${v.keys.map((k) => `${k}: ${commandText(v.props[k]!)}`).join(', ')} }`
      : '{}';
  if (isArr(v)) return v.items.length ? `[ ${v.items.map(commandText).join(', ')} ]` : '[]';
  if (v === null || isUndef(v)) return 'null';
  if (typeof v !== 'object') return String(v);
  switch (v.t) {
    case 'UUID':
      return `UUID("${dashed(v.hex)}")`;
    case 'ObjectId':
      return `ObjectId('${v.hex}')`;
    case 'Date':
      return `new Date(${v.ms ?? 0})`;
    case 'Long':
    case 'Decimal128':
    case 'number':
      return v.v;
    case 'Int32':
    case 'Double':
      return String(v.v);
    default:
      return v.t;
  }
}

export const dashed = (h: string): string =>
  `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;

/**
 * Throws mongod's error when access control doesn't let the session take `action` on a database.
 * `command` is the document mongosh sends, which starts with the command's name.
 */
export function allow(
  ev: Ev,
  server: Server,
  action: Action,
  db: string,
  command: () => [string, Value][],
  /** The rights it takes, where those are in other databases, as for the roles it gives. */
  rights: Right[] = [[action, db]],
): void {
  const { sess } = ev;
  const answers = rights.map(([act, on]) =>
    access(server, sess.login, !!sess.target?.loopback, act, on),
  );
  const answer = answers.find((a) => a !== 'yes') ?? 'yes';
  if (answer === 'yes') return;
  const doc = command();
  (ev.client.worked.refused ??= []).push({ command: doc[0]![0], db, user: sess.login?.user });
  if (answer === 'log in first')
    throw serverError(`Command ${doc[0]![0]} requires authentication`, 'Unauthorized');
  const lsid: Obj = obj([['id', { t: 'UUID', hex: (sess.lsid ??= randomUuid(ev.pg)) }]]);
  const errmsg = `not authorized on ${db} to execute command ${commandText(obj([...doc, ['lsid', lsid], ['$db', db]]))}`;
  mongodLog(
    server,
    nowMs(ev),
    'ACCESS',
    20436,
    `conn${sess.conn}`,
    'Checking authorization failed',
    { error: { code: 13, codeName: 'Unauthorized', errmsg } },
  );
  throw serverError(errmsg, 'Unauthorized');
}
