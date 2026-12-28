import upstream from '../../../../content/upstream/mongosh.json';
import { fileNow, readFile } from '../fs';
import { access, accessControl, localhostException } from '../mongod/auth';
import type { Login } from '../mongod/auth';
import { storeOf } from '../mongod/store';
import type { Ask, Playground, Server } from '../playground';
import type { Session } from '../shell/run';
import { shutdownMongod } from '../systemd/jobs';
import {
  add,
  clusterTime,
  conf,
  freeze,
  initiate,
  memberHello,
  reconfig,
  remove,
  replicationInfo,
  secondaryInfo,
  status,
  stepDownCmd,
} from '../replset/commands';
import { running, selfMember, setsOf } from '../replset/set';
import { inspect } from './inspect';
import type { InspectEnv } from './inspect';
import { codeFrame, parseJs } from './parse';
import type { Node, Stmt } from './parse';
import {
  collectionMethod,
  collectionNames,
  cursorMethod,
  databaseList,
  isCursor,
  PAGE,
} from './data';
import type { Ev } from './ev';
import {
  allow,
  invalidInput,
  missingArg,
  noDb,
  notActedOut,
  newId,
  nowMs,
  reach,
  serverError,
  SKIP,
  typeError,
} from './ev';
import {
  cmdLineOpts,
  hello,
  processId,
  MONGOSH_VERSION,
  noReplication,
  notYetInitialized,
  replicationOn,
  serverVersion,
  ShellError,
} from './server';
import type { Target } from './server';
import type { Api, Fn, Obj, Value } from './value';
import {
  arr,
  asNumber,
  getProp,
  isArr,
  isObj,
  isUndef,
  num,
  obj,
  setProp,
  UNDEFINED,
} from './value';
import {
  asksPassword,
  connectionStatus,
  kept,
  SENSITIVE,
  showRoles,
  showUsers,
  USER_METHODS,
  userMethod,
} from './users';

/**
 * An open mongosh session: what the learner types goes here until they leave it. Plain JSON, so
 * it survives a save and reload of the lab.
 */
export interface MongoshSession {
  /** Who runs it, for ~/.mongodb. */
  user: string;
  home: string;
  /** The connection string, as `db.getMongo()` prints it. */
  uri: string;
  /** Where it connects; null with --nodb. */
  target: Target | null;
  db: string;
  /** The mongod run (by PID) the open connection goes to, or null when it needs a new one. */
  pid: number | null;
  /** mongod's number for the connection commands go over. */
  conn: number;
  vars: Record<string, Value>;
  /** Lines of an unfinished command, while the `|` prompt shows. */
  pending: string[] | null;
  /** Ctrl+C came on an empty line just before, and another one leaves mongosh. */
  interrupted?: boolean;
  history: string[];
  /** Connected through a replica set connection string: commands go to its primary. */
  rs?: string;
  /** Who it is logged in as. */
  login?: Login;
  /** The ID of its session on the server, once a message has shown it. */
  lsid?: string;
  /** The end of the last ObjectId it made: the next one counts on from there. */
  lastId?: string;
  /** What `it` prints next: the rest of the last find(). */
  more?: Value[];
}

export const HELP = upstream as { usage: string; shellHelp: string; rsHelp: string };

const MONGOSH_WIKI = '\nFor mongosh info see: https://www.mongodb.com/docs/mongodb-shell/\n';
const TELEMETRY =
  '\nTo help improve our products, pseudo-anonymous usage data is collected from interactive and agentic sessions only, and sent to MongoDB periodically (https://www.mongodb.com/legal/privacy-policy).\nYou can opt-out by running the disableTelemetry() command.\n';

export function greeting(client: Server, sess: MongoshSession, server: Server | null): string {
  let text = '';
  // Without a login, mongod doesn't tell its version either.
  const known = server && mayAsk(server, sess);
  if (server) text += `Using MongoDB:\t\t${known ? serverVersion(server) : undefined}\n`;
  text += `Using Mongosh:\t\t${MONGOSH_VERSION}\n`;
  text += `${MONGOSH_WIKI}\n`;
  const config = readConfig(client, sess);
  if (!config.disableGreetingMessage) {
    text += `${TELEMETRY}\n`;
    writeConfig(client, sess, {
      ...config,
      enableTelemetry: config.enableTelemetry ?? true,
      disableGreetingMessage: true,
    });
  }
  const reads =
    server && access(server, sess.login, !!sess.target?.loopback, 'getLog', 'admin') === 'yes';
  const warnings = (reads && server.mongod?.warnings) || [];
  if (warnings.length) {
    text += '------\n   The server generated these startup warnings when booting\n';
    for (const w of warnings) text += `   ${w}\n`;
    text += '------\n\n';
  }
  return text;
}

/** Whether a session may run the commands that need a login and no role. */
const mayAsk = (server: Server, sess: MongoshSession): boolean =>
  !accessControl(server) ||
  !!sess.login ||
  localhostException(storeOf(server), !!sess.target?.loopback);

interface Config {
  enableTelemetry?: boolean;
  disableGreetingMessage?: boolean;
}

const dir = (sess: { home: string }) => `${sess.home}/.mongodb/mongosh`;

/** mongosh keeps its settings and logs in ~/.mongodb/mongosh, created with mode 0700. */
export function ensureDir(client: Server, sess: { home: string; user: string }): void {
  for (const d of [`${sess.home}/.mongodb`, dir(sess)]) {
    client.fs.dirs[d] ??= { owner: sess.user, group: sess.user, mode: 0o700 };
  }
}

/**
 * mongosh keeps what was typed in ~/.mongodb/mongosh/mongosh_repl_history, newest first, with
 * no newline after the last entry (as recorded with mongosh 2.14.3). exit is saved too. A command
 * read as several lines becomes one. A line with a password in it is forgotten.
 */
function remember(client: Server, sess: MongoshSession, src: string): void {
  ensureDir(client, sess);
  const path = `${dir(sess)}/mongosh_repl_history`;
  const saved = client.fs.files[path]?.content ?? '';
  let old = saved ? saved.split('\n') : [];
  if (sess.pending) {
    const before = oneLine(sess.pending);
    if (sess.history.at(-1) === before) sess.history.pop();
    if (old[0] === before) old = old.slice(1);
  }
  const entry = oneLine(src.split('\n'));
  const lines = sess.pending ? /passwordPrompt\(/ : /^$/;
  if (SENSITIVE.test(entry) && !lines.test(entry)) return;
  sess.history.push(entry);
  client.fs.files[path] = {
    content: [entry, ...old].join('\n'),
    owner: sess.user,
    group: sess.user,
    mode: 0o600,
    mtime: fileNow(),
  };
}

const oneLine = (lines: string[]): string =>
  lines.length < 2
    ? (lines[0] ?? '')
    : lines
        .map((l) => l.trim().replace(/\/\/(.*)$/, '/*$1*/'))
        .filter(Boolean)
        .join(' ');

function readConfig(client: Server, sess: MongoshSession): Config {
  const f = readFile(client, `${dir(sess)}/config`, 'root');
  if ('error' in f) return {};
  try {
    return JSON.parse(f.content) as Config;
  } catch {
    return {};
  }
}

function writeConfig(client: Server, sess: MongoshSession, config: Config): void {
  ensureDir(client, sess);
  client.fs.files[`${dir(sess)}/config`] = {
    content: JSON.stringify(config),
    owner: sess.user,
    group: sess.user,
    mode: 0o600,
  };
}

/** The prompt: the database name, `>` with no connection, `|` while a command is unfinished. */
export function mongoshPrompt(pg: Playground, sess: MongoshSession): string {
  if (sess.pending) return '| ';
  if (!sess.target) return '> ';
  // A member of an initiated set: mongosh puts the set's name and the member's state first.
  const k = sess.rs ? (setsOf(pg)[sess.rs]?.primary ?? null) : sess.target.server;
  const sv = k !== null ? pg.servers[k] : undefined;
  const config = sv?.repl?.config;
  if (sv && config && running(sv, config._id)) {
    const r = sv.repl!;
    const state =
      r.state === 'PRIMARY' ? 'primary' : r.state === 'SECONDARY' ? 'secondary' : 'other';
    return `${config._id} [${sess.rs ? '' : 'direct: '}${state}] ${sess.db}> `;
  }
  return `${sess.db}> `;
}

/** Shell commands bash users type into mongosh by mistake. */
const SHELL_WORDS = new Set([
  'sudo',
  'systemctl',
  'mongosh',
  'mongod',
  'cat',
  'ls',
  'cd',
  'firewall-cmd',
  'vi',
  'nano',
  'dnf',
  'yum',
  'sed',
  'echo',
  'tail',
  'journalctl',
  'ssh',
  'grep',
  'ping',
]);

/**
 * One line typed at the mongosh prompt. Returns the exit status when the session ends.
 */
export function mongoshInput(s: Session, client: Server, input: string): number | null {
  const sess = s.host.mongosh!;
  const ev = interactive(s, client);
  delete sess.interrupted;
  if (!sess.pending && !input.trim()) {
    // The REPL prints the empty line's undefined as an empty line.
    ev.write('\n');
    return null;
  }
  const src = sess.pending ? [...sess.pending, input].join('\n') : input;
  remember(client, sess, src);
  sess.pending = null;
  if (!src.includes('\n')) {
    const direct = directCommand(ev, src.trim());
    if (direct !== undefined) return ev.exit ?? direct;
  }
  const r = parseJs(src);
  if (r.kind === 'incomplete') {
    sess.pending = src.split('\n');
    return null;
  }
  if (r.kind === 'unsupported') {
    ev.info(
      `(the lab reads mongosh commands without running them as JavaScript, so it skips ${r.what})`,
    );
    return null;
  }
  if (r.kind === 'error') {
    const f = codeFrame(src, r.pos);
    ev.write(`Uncaught:\nSyntaxError: ${r.message} (${f.line}:${f.col})\n\n${f.text}\n\n`, 'err');
    const word = /^\s*([\w-]+)/.exec(src)?.[1];
    if (word && SHELL_WORDS.has(word)) {
      s.notes.push({
        kind: 'mistake',
        text: `${word} is a shell command, and this is mongosh. Type exit to get back to bash, then run it there.`,
      });
    }
    return null;
  }
  return runTyped(ev, r, src);
}

/** The password typed at passwordPrompt()'s question: the statement that asked runs with it. */
export function mongoshAnswer(
  s: Session,
  client: Server,
  ask: Extract<Ask, { kind: 'passwordPrompt' }>,
  password: string,
): number | null {
  const ev = interactive(s, client);
  ev.password = password;
  const r = parseJs(ask.src);
  return r.kind === 'ok' ? runTyped(ev, r, ask.src, ask.at) : null;
}

function interactive(s: Session, client: Server): Ev {
  return {
    s,
    pg: s.playground,
    client,
    sess: s.host.mongosh!,
    interactive: true,
    src: '',
    write: (text, kind = 'out') => s.screen.write(text, kind),
    info: (text) => s.screen.write(text + '\n', 'info'),
    exit: null,
  };
}

function runTyped(ev: Ev, r: { stmts: Stmt[]; src: string }, src: string, from = 0): number | null {
  ev.src = r.src;
  const v = runStatements(ev, r.stmts, src, from);
  if (v !== undefined) ev.client.worked.mongosh.push(kept(src));
  if (v !== undefined && ev.exit === null) printResult(ev, v);
  return ev.exit;
}

/**
 * Runs parsed statements, starting at one of them. Returns the value of the last one, or nothing
 * after an error (printed) or when one waits for a password.
 */
function runStatements(ev: Ev, stmts: Stmt[], src: string, from = 0): Value | undefined {
  try {
    let last: Value = UNDEFINED;
    for (const [k, st] of stmts.entries()) {
      if (k < from) continue;
      last = UNDEFINED;
      const asks = asksPassword(st);
      if (asks === 'elsewhere' || (asks === 'yes' && !ev.interactive)) {
        ev.info(
          "(the lab asks for one password at a time, typed at mongosh's prompt, and only in db.createUser(), db.auth(), db.updateUser() and db.changeUserPassword())",
        );
        return undefined;
      }
      if (asks === 'yes' && ev.password === undefined) {
        ev.write('Enter password\n');
        ev.pg.ask = { kind: 'passwordPrompt', src, at: k };
        return undefined;
      }
      if (st.k === 'decl') {
        for (const [name, init] of st.names) {
          ev.sess.vars[name] = init ? evaluate(ev, init) : UNDEFINED;
        }
      } else last = evaluate(ev, st.e);
      delete ev.password;
      if (ev.exit !== null) return UNDEFINED;
    }
    return last;
  } catch (e) {
    if (!(e instanceof ShellError)) throw e;
    printError(ev, e);
    return undefined;
  }
}

/** The REPL prints each result; undefined prints as an empty line. */
function printResult(ev: Ev, v: Value): void {
  if (v === SKIP) return;
  if (isCursor(v)) return printPage(ev, v.items);
  if (typeof v === 'object' && v !== null && v.t === 'object' && v.abridged) {
    ev.info(`(${v.abridged})`);
    return;
  }
  if (typeof v === 'object' && v !== null && v.t === 'function') {
    const name = v.self
      ? `${v.self.kind === 'mongo' ? 'db.getMongo()' : v.self.kind}.${v.name}`
      : v.name;
    ev.info("(mongosh prints the function's own details here)");
    ev.s.notes.push({
      kind: 'mistake',
      text: `${name} is a function. Add () to call it: ${name}()`,
    });
    return;
  }
  ev.write(formatResult(ev, v) + '\n');
}

/** A page of a cursor's documents. The rest wait for `it`. An empty one prints an empty line. */
function printPage(ev: Ev, items: Value[]): void {
  const more = items.slice(PAGE);
  ev.sess.more = more.length ? more : undefined;
  const page = items.slice(0, PAGE);
  ev.write(page.length ? `${formatResult(ev, arr(page, true))}\n` : '\n');
  if (more.length) ev.write('Type "it" for more\n');
}

function env(ev: Ev): InspectEnv {
  return { deep: ev.interactive, uri: ev.sess.uri };
}

/**
 * mongosh's formatOutput: a string as it is unless it has a control character other than tab or
 * newline, undefined as nothing, the rest inspected.
 */
export function formatResult(ev: Ev, v: Value): string {
  // eslint-disable-next-line no-control-regex
  if (typeof v === 'string' && !/[\x00-\x08\x0B-\x1F\x7F-\x9F]/.test(v)) return v;
  if (isUndef(v)) return '';
  return inspect(v, env(ev));
}

export function formatError(e: ShellError, interactive: boolean): string {
  let text = `${e.name}${interactive && e.codeName ? `[${e.codeName}]` : ''}: ${e.message}`;
  if (e.cause) text += `\nCaused by: \n${formatError(e.cause, interactive)}`;
  return text;
}

/**
 * Node's REPL writes "Uncaught " before an error and mongosh starts its error with a carriage
 * return, so on screen a one-line error overwrites it; a longer one leaves "Uncaught:" above.
 */
function printError(ev: Ev, e: ShellError): void {
  const text = [formatError(e, ev.interactive), ...(ev.interactive ? e.details : [])].join('\n');
  if (!ev.interactive) ev.write(text + '\n', 'err');
  else ev.write(`${text.includes('\n') ? 'Uncaught:\n' : ''}${text}\n`, 'err');
  note(ev, e);
}

function note(ev: Ev, e: ShellError): void {
  const push = (text: string, kind: 'mistake' | 'info' = 'info') => ev.s.notes.push({ text, kind });
  if (e.codeName === 'NoReplicationEnabled') {
    push(
      'This mongod runs without replication. The replica set tutorial sets replication.replSetName in /etc/mongod.conf, then restarts mongod.',
    );
  } else if (e.name === 'ReferenceError') {
    push(
      "mongosh doesn't know that name. Commands start with db. or rs., and strings need quotes.",
      'mistake',
    );
  } else if (e.codeName === 'NodeNotFound') {
    // rs.initiate()'s quorum check: mongod on this server couldn't reach a member.
    const host = /: (\S+?):\d+ failed with/.exec(e.message)?.[1] ?? 'a member';
    if (e.message.includes('No route to host')) {
      push(
        `${host}'s firewall turned mongod away. The tutorial's Connectivity step opens port 27017 to the other members on every server, then reloads firewalld.`,
      );
    } else if (e.message.includes('Connection refused')) {
      push(
        `Nothing on ${host} listens on that address: mongod isn't running there, or its bindIp leaves out its hostname. Check with sudo systemctl status mongod on ${host}.`,
      );
    } else if (e.message.includes('not running using replication')) {
      push(
        `mongod on ${host} runs without replication.replSetName. Set it in /etc/mongod.conf there and restart mongod.`,
      );
    } else if (e.message.includes('Host not found')) {
      push(`This server can't resolve ${host}: it isn't in /etc/hosts here.`);
    }
  } else if (e.codeName === 'NewReplicaSetConfigurationIncompatible') {
    push("Every member's replication.replSetName must match the _id in rs.initiate()'s document.");
  } else if (e.codeName === 'AlreadyInitialized') {
    push('The set is already initiated. rs.status() shows its members; rs.add() adds one.');
  } else if (e.codeName === 'NotWritablePrimary') {
    push(
      'Only the primary takes this. db.hello().primary names it: connect there with mongosh --host, or use a connection string with replicaSet=rs0.',
    );
  } else if (e.codeName === 'NotYetInitialized') {
    push('The set has no config yet: run rs.initiate() on one member, once.', 'info');
  } else if (e.codeName === 'Unauthorized') accessNote(ev, e.message, push);
  else if (e.codeName === 'RoleNotFound' && /AnyDatabase@|root@|cluster/.test(e.message)) {
    push('Only the admin database has that role. Name it there: { role: ..., db: "admin" }');
  }
}

function accessNote(ev: Ev, message: string, push: (text: string) => void): void {
  const { login } = ev.sess;
  if (message.endsWith('requires authentication')) {
    push(
      'Access control is on, and this session has no login. Leave with exit and start mongosh with -u, -p and --authenticationDatabase, or use db.auth() in the database the user was created in.',
    );
  } else if (login && message.startsWith('not authorized on')) {
    push(
      `${login.user} is logged in, but none of its roles allows this here. db.runCommand({ connectionStatus: 1 }) shows its roles.`,
    );
  } else if (message.startsWith('not authorized on')) {
    push(
      'There is no user yet, so a connection from the server itself may create the first one, in the admin database, and do little else. The docs call this the localhost exception.',
    );
  }
}

/** `use`, `show`, `exit` and the other words mongosh reads before JavaScript. */
function directCommand(ev: Ev, line: string): number | null | undefined {
  const text = line.replace(/;\s*$/, '');
  if (text === '.exit' || text === 'exit' || text === 'quit') return 0;
  const m = /^(use|show|it|help|cls)(?:\s+(\S+)(?:\s+(.*))?)?$/.exec(text);
  if (!m) return undefined;
  const [, cmd, arg] = m;
  try {
    switch (cmd) {
      case 'use':
        if (!arg) throw missingArg('Mongo.use');
        ev.write(useDb(ev, arg) + '\n');
        return null;
      case 'show':
        return show(ev, arg);
      case 'it':
        if (ev.sess.more) printPage(ev, ev.sess.more);
        else ev.write('no cursor\n');
        return null;
      case 'help':
        if (arg) return undefined;
        ev.write(HELP.shellHelp + '\n');
        return null;
      case 'cls':
        ev.s.cleared = true;
        return null;
    }
  } catch (e) {
    if (!(e instanceof ShellError)) throw e;
    printError(ev, e);
    return null;
  }
  return undefined;
}

function useDb(ev: Ev, name: string): string {
  if (!ev.sess.target) throw noDb();
  if (name === ev.sess.db) return `already on db ${name}`;
  ev.sess.db = name;
  return `switched to db ${name}`;
}

function show(ev: Ev, what: string | undefined): null {
  switch (what) {
    case 'dbs':
    case 'databases': {
      const rows = databaseList(ev);
      if (!rows.length) {
        ev.write('\n');
        return null;
      }
      const width = Math.max(...rows.map(([n]) => n.length));
      const sizes = rows.map(([, b]) => `${(b / 1024).toFixed(2)} KiB`);
      const sw = Math.max(...sizes.map((x) => x.length));
      ev.write(
        rows.map(([n], k) => `${n.padEnd(width)}  ${sizes[k]!.padStart(sw)}`).join('\n') + '\n',
      );
      return null;
    }
    case 'collections':
    case 'tables':
      ev.write(collectionNames(ev, ev.sess.db).join('\n') + '\n');
      return null;
    case 'users':
      ev.write(formatResult(ev, showUsers(ev, ev.sess.db)) + '\n');
      return null;
    case 'roles': {
      const roles = showRoles(ev, ev.sess.db);
      if (roles !== SKIP) ev.write(formatResult(ev, roles) + '\n');
      return null;
    }
    case 'profile':
    case 'log':
    case 'logs':
    case 'startupWarnings':
    case 'automationNotices':
    case 'nonGenuineMongoDBCheck':
      ev.info(`(the lab doesn't act out show ${what} yet)`);
      return null;
    default:
      throw invalidInput(`'${what}' is not a valid argument for "show".`);
  }
}

/** Methods of `db`; any other name is a collection. */
const DB_METHODS = new Set([
  'getMongo',
  'getName',
  'version',
  'hello',
  'isMaster',
  'runCommand',
  'adminCommand',
  'serverCmdLineOpts',
  'getSiblingDB',
  'getCollection',
  'getCollectionNames',
  'getCollectionInfos',
  'help',
  'stats',
  'serverStatus',
  'hostInfo',
  'serverBuildInfo',
  'currentOp',
  'killOp',
  'dropDatabase',
  'createCollection',
  'createView',
  ...USER_METHODS,
  'createRole',
  'getRoles',
  'shutdownServer',
  'fsyncLock',
  'fsyncUnlock',
  'getLogComponents',
  'setLogLevel',
  'getProfilingStatus',
  'setProfilingLevel',
  'printReplicationInfo',
  'printSecondaryReplicationInfo',
  'getReplicationInfo',
  'aggregate',
  'watch',
  'rotateCertificates',
  'listCommands',
  'commandHelp',
  'getLastError',
  'getLastErrorObj',
  'serverBits',
  'isVersion',
]);

const RS_METHODS = new Set([
  'initiate',
  'config',
  'conf',
  'reconfig',
  'reconfigForPSASet',
  'status',
  'isMaster',
  'hello',
  'printSecondaryReplicationInfo',
  'printSlaveReplicationInfo',
  'printReplicationInfo',
  'add',
  'addArb',
  'remove',
  'freeze',
  'stepDown',
  'syncFrom',
  'secondaryOk',
  'help',
]);

const MONGO_METHODS = new Set([
  'getURI',
  'getDBNames',
  'getDB',
  'getDBs',
  'setReadPref',
  'getReadPrefMode',
  'getReadPrefTagSet',
  'getReadConcern',
  'setReadConcern',
  'getWriteConcern',
  'setWriteConcern',
  'startSession',
  'close',
  'watch',
  'help',
  'use',
  'show',
]);

const COLLECTION_METHODS = new Set([
  'find',
  'findOne',
  'insertOne',
  'insertMany',
  'insert',
  'updateOne',
  'updateMany',
  'update',
  'replaceOne',
  'deleteOne',
  'deleteMany',
  'remove',
  'countDocuments',
  'count',
  'estimatedDocumentCount',
  'aggregate',
  'distinct',
  'drop',
  'createIndex',
  'createIndexes',
  'getIndexes',
  'dropIndex',
  'dropIndexes',
  'stats',
  'findOneAndUpdate',
  'findOneAndDelete',
  'findOneAndReplace',
  'bulkWrite',
  'renameCollection',
  'watch',
  'explain',
  'help',
  'exists',
  'getName',
  'getFullName',
  'validate',
  'totalSize',
  'dataSize',
  'storageSize',
]);

const GLOBALS = new Set([
  'print',
  'printjson',
  'version',
  'sleep',
  'exit',
  'quit',
  'help',
  'cls',
  'isInteractive',
  'disableTelemetry',
  'enableTelemetry',
  'ObjectId',
  'ISODate',
  'Date',
  'NumberLong',
  'Long',
  'NumberInt',
  'Int32',
  'Double',
  'NumberDecimal',
  'Decimal128',
  'Timestamp',
  'MinKey',
  'MaxKey',
  'UUID',
  'BinData',
  'load',
  'Mongo',
  'connect',
  'passwordPrompt',
  'convertShardKeyToHashed',
]);

function evaluate(ev: Ev, n: Node): Value {
  switch (n.k) {
    case 'num':
      return num(n.v);
    case 'str':
      return n.v;
    case 'id':
      return lookup(ev, n.name);
    case 'obj':
      return obj(n.props.map(([k, v]) => [k, evaluate(ev, v)]));
    case 'arr':
      return arr(n.items.map((i) => (i ? evaluate(ev, i) : UNDEFINED)));
    case 'member':
      return member(ev, evaluate(ev, n.obj), propName(ev, n.prop), n);
    case 'call':
      return call(ev, n);
    case 'new':
      return construct(ev, n);
    case 'unary':
      return unary(n.op, evaluate(ev, n.arg));
    case 'bin':
      return binary(ev, n.op, n.l, n.r);
    case 'cond':
      return evaluate(ev, truthy(evaluate(ev, n.test)) ? n.yes : n.no);
    case 'assign':
      return assign(ev, n);
    case 'update': {
      const before = toNumber(evaluate(ev, n.target));
      const after = before + (n.op === '++' ? 1 : -1);
      assign(ev, {
        k: 'assign',
        op: '=',
        target: n.target,
        value: { k: 'num', v: after },
        start: 0,
      });
      return num(n.prefix ? after : before);
    }
  }
}

function lookup(ev: Ev, name: string): Value {
  if (Object.hasOwn(ev.sess.vars, name)) return ev.sess.vars[name]!;
  switch (name) {
    case 'true':
      return true;
    case 'false':
      return false;
    case 'null':
      return null;
    case 'undefined':
      return UNDEFINED;
    case 'NaN':
      return num(NaN);
    case 'Infinity':
      return num(Infinity);
    case 'db':
      if (!ev.sess.target) throw noDb();
      return { t: 'api', kind: 'db', db: ev.sess.db };
    case 'rs':
      if (!ev.sess.target) throw noDb();
      return { t: 'api', kind: 'rs', db: ev.sess.db };
    case 'console':
      return obj([['log', { t: 'function', name: 'log' }]]);
  }
  if (GLOBALS.has(name)) return { t: 'function', name };
  throw new ShellError('ReferenceError', `${name} is not defined`);
}

function propName(ev: Ev, prop: string | Node): string {
  if (typeof prop === 'string') return prop;
  const v = evaluate(ev, prop);
  return typeof v === 'string' ? v : formatResult(ev, v);
}

/** The text of an expression as typed, for error messages that quote it. */
function source(ev: Ev, n: Node): string {
  if (n.k === 'id') return n.name;
  if (n.k === 'member' || n.k === 'call') return ev.src.slice(n.start, n.end);
  return 'expression';
}

function member(ev: Ev, o: Value, name: string, n: Node): Value {
  if (o === null || isUndef(o)) {
    if (n.k === 'member' && n.optional) return UNDEFINED;
    throw typeError(
      `Cannot read properties of ${o === null ? 'null' : 'undefined'} (reading '${name}')`,
    );
  }
  if (typeof o === 'string') {
    if (name === 'length') return o.length;
    return /^\d+$/.test(name) ? (o[Number(name)] ?? UNDEFINED) : UNDEFINED;
  }
  if (typeof o !== 'object') return UNDEFINED;
  switch (o.t) {
    case 'object':
      return getProp(o, name);
    case 'array':
      if (name === 'length') return o.items.length;
      return /^\d+$/.test(name) ? (o.items[Number(name)] ?? UNDEFINED) : UNDEFINED;
    case 'api':
      return apiMember(o, name);
    default:
      return UNDEFINED;
  }
}

function apiMember(o: Api, name: string): Value {
  const fn = (): Fn => ({ t: 'function', self: o, name });
  switch (o.kind) {
    case 'db':
      return DB_METHODS.has(name) ? fn() : { t: 'api', kind: 'collection', db: o.db, name };
    case 'rs':
      return RS_METHODS.has(name) ? fn() : UNDEFINED;
    case 'mongo':
      return MONGO_METHODS.has(name) ? fn() : UNDEFINED;
    case 'collection':
      return COLLECTION_METHODS.has(name)
        ? fn()
        : { t: 'api', kind: 'collection', db: o.db, name: `${o.name}.${name}` };
  }
}

/** String methods a lesson might use, called on a string value. */
function stringMethod(ev: Ev, str: string, name: string, args: Value[]): Value | undefined {
  const arg = (k: number) =>
    typeof args[k] === 'string' ? (args[k] as string) : toText(ev, args[k] ?? UNDEFINED);
  switch (name) {
    case 'repeat':
      return str.repeat(Math.max(0, toNumber(args[0] ?? 0) || 0));
    case 'toUpperCase':
      return str.toUpperCase();
    case 'toLowerCase':
      return str.toLowerCase();
    case 'trim':
      return str.trim();
    case 'includes':
      return str.includes(arg(0));
    case 'startsWith':
      return str.startsWith(arg(0));
    case 'endsWith':
      return str.endsWith(arg(0));
    case 'split':
      return arr(str.split(arg(0)));
    default:
      return undefined;
  }
}

function call(ev: Ev, n: Extract<Node, { k: 'call' }>): Value {
  if (n.callee.k === 'member') {
    const self = evaluate(ev, n.callee.obj);
    if (typeof self === 'string') {
      const r = stringMethod(
        ev,
        self,
        propName(ev, n.callee.prop),
        n.args.map((a) => evaluate(ev, a)),
      );
      if (r !== undefined) return r;
    }
    if (isCursor(self)) {
      const name = propName(ev, n.callee.prop);
      return cursorMethod(
        ev,
        self,
        name,
        n.args.map((a) => evaluate(ev, a)),
      );
    }
  }
  const callee = evaluate(ev, n.callee);
  const args = n.args.map((a) => evaluate(ev, a));
  if (typeof callee !== 'object' || callee === null || callee.t !== 'function') {
    throw typeError(`${source(ev, n.callee)} is not a function`);
  }
  if (!callee.self) return callGlobal(ev, callee.name, args);
  switch (callee.self.kind) {
    case 'db':
      return callDb(ev, callee.self, callee.name, args);
    case 'rs':
      return callRs(ev, callee.name, args);
    case 'mongo':
      return callMongo(ev, callee.name, args);
    case 'collection':
      return collectionMethod(ev, callee.self.db!, callee.self.name!, callee.name, args);
  }
}

function callGlobal(ev: Ev, name: string, args: Value[]): Value {
  switch (name) {
    case 'print':
    case 'log':
      ev.write(args.map((a) => formatResult(ev, a)).join(' ') + '\n');
      return UNDEFINED;
    case 'printjson':
      ev.write(args.map((a) => printjson(ev, a)).join(' ') + '\n');
      return UNDEFINED;
    case 'version':
      return MONGOSH_VERSION;
    case 'sleep':
      ev.pg.clock += Math.max(0, asNumber(args[0] ?? 0) ?? 0) / 1000;
      return UNDEFINED;
    case 'exit':
    case 'quit':
      ev.exit = asNumber(args[0] ?? 0) ?? 0;
      return UNDEFINED;
    case 'help':
      return helpText(ev);
    case 'cls':
      ev.s.cleared = true;
      return UNDEFINED;
    case 'isInteractive':
      return ev.interactive;
    case 'disableTelemetry':
    case 'enableTelemetry': {
      const on = name === 'enableTelemetry';
      writeConfig(ev.client, ev.sess, { ...readConfig(ev.client, ev.sess), enableTelemetry: on });
      return on ? 'Telemetry is now enabled.' : 'Telemetry is now disabled.';
    }
    case 'passwordPrompt':
      return ev.password ?? SKIP;
    case 'load':
    case 'Mongo':
    case 'connect':
    case 'convertShardKeyToHashed':
      return notActedOut(ev, `${name}()`);
    default:
      return bsonValue(ev, name, args);
  }
}

function helpText(ev: Ev): Value {
  ev.write(HELP.shellHelp + '\n');
  return SKIP;
}

function printjson(ev: Ev, v: Value): string {
  if (typeof v === 'string') return v;
  return inspect(v, { ...env(ev), printjson: true });
}

const HEX24 = /^[\da-fA-F]{24}$/;

function bsonValue(ev: Ev, name: string, args: Value[]): Value {
  const a = args[0];
  const str = typeof a === 'string' ? a : undefined;
  switch (name) {
    case 'ObjectId':
      if (str !== undefined && !HEX24.test(str)) {
        throw new ShellError(
          'BSONError',
          'input must be a 24 character hex string, 12 byte Uint8Array, or an integer',
        );
      }
      return { t: 'ObjectId', hex: str?.toLowerCase() ?? newId(ev) };
    case 'ISODate':
    case 'Date': {
      const ms = str !== undefined ? Date.parse(str) : (asNumber(a ?? UNDEFINED) ?? nowMs(ev));
      return { t: 'Date', ms: Number.isNaN(ms) ? null : ms };
    }
    case 'NumberLong':
    case 'Long': {
      if (name === 'NumberLong' && typeof a === 'number') {
        ev.write(
          'Warning: NumberLong: specifying a number as argument is deprecated and may lead to loss of precision, pass a string instead\n',
        );
      }
      return { t: 'Long', v: String(str ?? asNumber(a ?? 0) ?? 0) };
    }
    case 'NumberInt':
    case 'Int32':
      return { t: 'Int32', v: Math.trunc(Number(str ?? asNumber(a ?? 0) ?? 0)) };
    case 'Double':
      return { t: 'Double', v: Number(str ?? asNumber(a ?? 0) ?? 0) };
    case 'NumberDecimal':
    case 'Decimal128':
      return { t: 'Decimal128', v: String(str ?? asNumber(a ?? 0) ?? 0) };
    case 'Timestamp': {
      if (isObj(a ?? null)) {
        const o = a as Obj;
        return {
          t: 'Timestamp',
          time: asNumber(getProp(o, 't')) ?? 0,
          inc: asNumber(getProp(o, 'i')) ?? 0,
        };
      }
      return { t: 'Timestamp', time: asNumber(a ?? 0) ?? 0, inc: asNumber(args[1] ?? 0) ?? 0 };
    }
    case 'MinKey':
      return { t: 'MinKey' };
    case 'MaxKey':
      return { t: 'MaxKey' };
    case 'UUID':
      return {
        t: 'UUID',
        hex: (str ?? '00000000000040008000000000000000').replace(/-/g, '').toLowerCase(),
      };
    case 'BinData':
      return {
        t: 'Binary',
        base64: typeof args[1] === 'string' ? args[1] : '',
        sub: asNumber(a ?? 0) ?? 0,
      };
  }
  return notActedOut(ev, `${name}()`);
}

function construct(ev: Ev, n: Extract<Node, { k: 'new' }>): Value {
  const callee = evaluate(ev, n.callee);
  const args = n.args.map((a) => evaluate(ev, a));
  if (typeof callee !== 'object' || callee === null || callee.t !== 'function' || callee.self) {
    throw typeError(`${source(ev, n.callee)} is not a constructor`);
  }
  return callGlobal(ev, callee.name, args);
}

function callDb(ev: Ev, self: Api, name: string, args: Value[]): Value {
  switch (name) {
    case 'getMongo':
      return { t: 'api', kind: 'mongo' };
    case 'getName':
      return self.db!;
    case 'getSiblingDB':
    case 'getCollection':
      if (typeof args[0] !== 'string') throw missingArg(`Database.${name}`);
      return name === 'getSiblingDB'
        ? { t: 'api', kind: 'db', db: args[0] }
        : { t: 'api', kind: 'collection', db: self.db, name: args[0] };
    case 'version': {
      const server = reach(ev);
      if (!mayAsk(server, ev.sess))
        allow(ev, server, 'listDatabases', 'admin', () => [['buildInfo', 1]]);
      return serverVersion(server);
    }
    case 'hello':
    case 'isMaster': {
      return helloOf(ev, reach(ev), name === 'isMaster');
    }
    case 'serverCmdLineOpts':
      return runCommand(ev, 'admin', 'getCmdLineOpts');
    case 'getCollectionNames':
      return arr(collectionNames(ev, self.db!), true);
    case 'serverStatus': {
      const options = args[0];
      const extra = options && isObj(options) ? options : obj([]);
      return serverStatus(
        ev,
        obj([['serverStatus', 1], ...extra.keys.map((k): [string, Value] => [k, extra.props[k]!])]),
      );
    }
    case 'shutdownServer':
      return runCommand(ev, 'admin', 'shutdown');
    case 'runCommand':
    case 'adminCommand':
      return runCommand(ev, name === 'adminCommand' ? 'admin' : self.db!, args[0]);
    case 'printReplicationInfo':
    case 'printSecondaryReplicationInfo':
      return callRs(ev, name, args);
    default: {
      const answer = userMethod(ev, self.db!, name, args);
      return answer === undefined ? notActedOut(ev, `db.${name}()`) : answer;
    }
  }
}

/** db.runCommand() and db.adminCommand(): the commands a first session uses. */
function runCommand(ev: Ev, db: string, cmd: Value | undefined): Value {
  if (cmd === undefined) throw missingArg('Database.runCommand');
  const name = typeof cmd === 'string' ? cmd : isObj(cmd) ? cmd.keys[0] : undefined;
  if (!name) throw typeError('Cannot convert undefined or null to object');
  switch (name) {
    case 'ping':
      reach(ev);
      return obj([['ok', 1]], true);
    case 'hello':
    case 'isMaster':
    case 'ismaster':
      return helloOf(ev, reach(ev), name !== 'hello');
    case 'getCmdLineOpts': {
      if (db !== 'admin') return notActedOut(ev, 'getCmdLineOpts outside the admin database');
      const server = reach(ev);
      allow(ev, server, 'getCmdLineOpts', db, () => [['getCmdLineOpts', 1]]);
      return cmdLineOpts(server);
    }
    case 'connectionStatus':
      return connectionStatus(ev);
    case 'shutdown':
      return shutdown(ev, db);
    case 'serverStatus':
      return serverStatus(ev, cmd);
    case 'replSetGetStatus':
      return callRs(ev, 'status', []);
    case 'replSetGetConfig':
      return callRs(ev, 'conf', []);
    case 'replSetInitiate':
      return callRs(ev, 'initiate', []);
    default:
      return notActedOut(ev, `the ${name} command`);
  }
}

/** mongod stops, and with it the connection the command came over. */
function shutdown(ev: Ev, db: string): Value {
  const server = reach(ev);
  if (db !== 'admin')
    throw serverError('shutdown may only be run against the admin database.', 'Unauthorized');
  allow(ev, server, 'shutdown', db, () => [['shutdown', 1]]);
  const { host, port, loopback } = ev.sess.target!;
  if (!loopback && !accessControl(server))
    throw serverError(
      'shutdown must run from localhost when running db without auth',
      'Unauthorized',
    );
  shutdownMongod(ev.pg, server, nowMs(ev), ev.sess.conn);
  // It worked, though all that comes back is the end of the connection.
  ev.client.worked.mongosh.push(kept(ev.src));
  ev.sess.pid = null;
  throw new ShellError(
    'MongoNetworkError',
    `connection ${ev.interactive ? 4 : 1} to ${host === 'localhost' ? '127.0.0.1' : host}:${port} closed`,
  );
}

/**
 * serverStatus as the install page runs it, with `none: 1`: only the top-level fields (recorded
 * with mongod 9.0.9; `mem: 1` adds nothing there). A member of a set adds the cluster time. The
 * full document runs to hundreds of lines, so the lab leaves it out.
 */
function serverStatus(ev: Ev, cmd: Value): Value {
  const server = reach(ev);
  allow(ev, server, 'serverStatus', 'admin', () =>
    isObj(cmd) ? cmd.keys.map((k): [string, Value] => [k, cmd.props[k]!]) : [['serverStatus', 1]],
  );
  const none = isObj(cmd) && cmd.props.none !== undefined && truthy(cmd.props.none);
  const run = server.mongod!;
  const now = nowMs(ev);
  const up = Math.max(0, now - run.started);
  const set = server.repl?.config ? ev.pg.replsets?.[server.repl.config._id] : undefined;
  const doc = obj(
    [
      ['host', server.hostname],
      ['version', serverVersion(server)],
      ['process', 'mongod'],
      ['pid', { t: 'Long', v: String(run.pid) }],
      ['uptime', Math.floor(up / 1000)],
      ['uptimeMillis', { t: 'Long', v: String(up) }],
      ['uptimeEstimate', { t: 'Long', v: String(Math.floor(up / 1000)) }],
      ['localTime', { t: 'Date', ms: now }],
      ['ok', 1],
      ...(set ? clusterTime(ev.pg, set, now) : []),
    ],
    true,
  );
  if (!none) {
    doc.abridged =
      "serverStatus runs to hundreds of lines, which the lab doesn't show. With none: 1, as the install page runs it, you get its top-level fields";
  }
  return doc;
}

function helloOf(ev: Ev, server: Server, legacy: boolean): Value {
  const { repl } = server;
  // A member taken out of the set answers like a mongod that has no config yet.
  if (repl?.config && repl.state !== 'REMOVED' && running(server, repl.config._id)) {
    return memberHello(ev.pg, server, nowMs(ev), ev.sess.conn, processId(server.mongod!), legacy);
  }
  return hello(server, nowMs(ev), ev.sess.conn, legacy);
}

/** The command each rs method sends first, for the message when access control refuses it. */
const RS_COMMANDS: Record<string, string> = {
  status: 'replSetGetStatus',
  initiate: 'replSetInitiate',
  stepDown: 'replSetStepDown',
  freeze: 'replSetFreeze',
};

function callRs(ev: Ev, name: string, args: Value[]): Value {
  if (name === 'help') {
    ev.write(HELP.rsHelp + '\n');
    return SKIP;
  }
  if (name === 'hello' || name === 'isMaster') return helloOf(ev, reach(ev), name === 'isMaster');
  const server = reach(ev);
  allow(ev, server, 'replSet', 'admin', () => [[RS_COMMANDS[name] ?? 'replSetGetConfig', 1]]);
  if (!replicationOn(server)) {
    if (
      name === 'printReplicationInfo' ||
      name === 'printSecondaryReplicationInfo' ||
      name === 'printSlaveReplicationInfo' ||
      name === 'secondaryOk'
    ) {
      return notActedOut(ev, `rs.${name}()`);
    }
    throw noReplication(name === 'initiate');
  }
  const now = nowMs(ev);
  const { pg } = ev;
  if (name === 'initiate') {
    const a = args[0];
    return initiate(pg, server, a !== undefined && isObj(a) ? a : undefined, now);
  }
  const config = server.repl?.config;
  if (!config) {
    if (name === 'status' || name === 'conf' || name === 'config') throw notYetInitialized();
    return notActedOut(ev, `rs.${name}() before rs.initiate()`);
  }
  if (!selfMember(pg, server, config)) {
    throw new ShellError(
      'MongoServerError',
      'Our replica set config is invalid or we are not a member of it',
      'InvalidReplicaSetConfig',
    );
  }
  switch (name) {
    case 'status':
      return status(pg, server, now);
    case 'conf':
    case 'config':
      return conf(pg, server);
    case 'reconfig': {
      const a = args[0];
      if (a === undefined || !isObj(a)) throw missingArg('ReplicaSet.reconfig');
      return reconfig(pg, server, a, now);
    }
    case 'add':
      if (args[0] === undefined) throw missingArg('ReplicaSet.add');
      return add(pg, server, args[0], now);
    case 'remove':
      if (typeof args[0] !== 'string') throw missingArg('ReplicaSet.remove');
      return remove(pg, server, args[0], now);
    case 'stepDown':
      return stepDownCmd(pg, server, now, asNumber(args[0] ?? 60) ?? 60);
    case 'freeze':
      if (args[0] === undefined) throw missingArg('ReplicaSet.freeze');
      return freeze(pg, server, asNumber(args[0]) ?? 0, now);
    case 'printReplicationInfo':
      ev.write(replicationInfo(pg, server, now) + '\n');
      return SKIP;
    case 'printSecondaryReplicationInfo':
    case 'printSlaveReplicationInfo':
      ev.write(secondaryInfo(pg, server, now) + '\n');
      return SKIP;
    default:
      return notActedOut(ev, `rs.${name}()`);
  }
}

function callMongo(ev: Ev, name: string, args: Value[]): Value {
  switch (name) {
    case 'getURI':
      return ev.sess.uri;
    case 'getDBNames':
      return arr(databaseList(ev).map(([n]) => n));
    case 'getDB':
      if (typeof args[0] !== 'string') throw missingArg('Mongo.getDB');
      return { t: 'api', kind: 'db', db: args[0] };
    case 'use':
      if (typeof args[0] !== 'string') throw missingArg('Mongo.use');
      return useDb(ev, args[0]);
    default:
      return notActedOut(ev, `db.getMongo().${name}()`);
  }
}

function truthy(v: Value): boolean {
  if (v === null || v === false || v === 0 || v === '') return false;
  if (
    typeof v === 'object' &&
    (v.t === 'undefined' || (v.t === 'number' && (v.v === 'NaN' || v.v === '-0')))
  )
    return false;
  return true;
}

function toNumber(v: Value): number {
  const n = asNumber(v);
  if (n !== null) return n;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null) return 0;
  if (typeof v === 'string') return v.trim() === '' ? 0 : Number(v);
  return NaN;
}

function toText(ev: Ev, v: Value): string {
  if (typeof v === 'string') return v;
  if (isUndef(v)) return 'undefined';
  if (isObj(v)) return '[object Object]';
  if (isArr(v))
    return v.items.map((i) => (i === null || isUndef(i) ? '' : toText(ev, i))).join(',');
  return formatResult(ev, v);
}

function unary(op: string, v: Value): Value {
  switch (op) {
    case '!':
      return !truthy(v);
    case '-':
      return num(-toNumber(v));
    case '+':
      return num(toNumber(v));
    default:
      return num(~toNumber(v));
  }
}

function equal(a: Value, b: Value): boolean {
  const x = asNumber(a);
  const y = asNumber(b);
  if (x !== null && y !== null) return x === y;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return a === b;
  if (isUndef(a) && isUndef(b)) return true;
  return a === b;
}

function binary(ev: Ev, op: string, ln: Node, rn: Node): Value {
  if (op === '&&' || op === '||' || op === '??') {
    const l = evaluate(ev, ln);
    if (op === '&&') return truthy(l) ? evaluate(ev, rn) : l;
    if (op === '||') return truthy(l) ? l : evaluate(ev, rn);
    return l === null || isUndef(l) ? evaluate(ev, rn) : l;
  }
  const l = evaluate(ev, ln);
  const r = evaluate(ev, rn);
  switch (op) {
    case '+':
      if (
        typeof l === 'string' ||
        typeof r === 'string' ||
        isObj(l) ||
        isArr(l) ||
        isObj(r) ||
        isArr(r)
      ) {
        return toText(ev, l) + toText(ev, r);
      }
      return num(toNumber(l) + toNumber(r));
    case '-':
      return num(toNumber(l) - toNumber(r));
    case '*':
      return num(toNumber(l) * toNumber(r));
    case '/':
      return num(toNumber(l) / toNumber(r));
    case '%':
      return num(toNumber(l) % toNumber(r));
    case '**':
      return num(toNumber(l) ** toNumber(r));
    case '===':
    case '==':
      return equal(l, r);
    case '!==':
    case '!=':
      return !equal(l, r);
    case '<':
      return toNumber(l) < toNumber(r);
    case '>':
      return toNumber(l) > toNumber(r);
    case '<=':
      return toNumber(l) <= toNumber(r);
    case '>=':
      return toNumber(l) >= toNumber(r);
    default:
      return num(NaN);
  }
}

function assign(ev: Ev, n: Extract<Node, { k: 'assign' }>): Value {
  const current = (): Value =>
    n.target.k === 'id' ? lookup(ev, n.target.name) : evaluate(ev, n.target);
  let value = evaluate(ev, n.value);
  if (n.op !== '=') {
    const op = n.op.slice(0, -1);
    const before = current();
    value =
      op === '+' && (typeof before === 'string' || typeof value === 'string')
        ? toText(ev, before) + toText(ev, value)
        : num(arith(op, toNumber(before), toNumber(value)));
  }
  if (n.target.k === 'id') {
    if (['db', 'rs', 'print', 'version'].includes(n.target.name)) {
      throw typeError('Assignment to constant variable.');
    }
    ev.sess.vars[n.target.name] = value;
    return value;
  }
  const t = n.target as Extract<Node, { k: 'member' }>;
  const o = evaluate(ev, t.obj);
  const key = propName(ev, t.prop);
  if (o === null || isUndef(o)) {
    throw typeError(
      `Cannot set properties of ${o === null ? 'null' : 'undefined'} (setting '${key}')`,
    );
  }
  if (isObj(o)) setProp(o, key, value);
  else if (isArr(o) && /^\d+$/.test(key)) {
    const i = Number(key);
    while (o.items.length < i) o.items.push(UNDEFINED);
    o.items[i] = value;
  }
  return value;
}

function arith(op: string, a: number, b: number): number {
  switch (op) {
    case '-':
      return a - b;
    case '*':
      return a * b;
    case '/':
      return a / b;
    case '%':
      return a % b;
    default:
      return a + b;
  }
}

/** --eval: each script in turn, without the interactive deep inspect; the last result prints. */
export function evalScripts(
  s: Session,
  client: Server,
  sess: MongoshSession,
  scripts: string[],
  out: (text: string) => void,
  err: (text: string) => void,
): number {
  let failed = false;
  const ev: Ev = {
    s,
    pg: s.playground,
    client,
    sess,
    interactive: false,
    src: '',
    write: (text, kind = 'out') => {
      if (kind === 'err') {
        failed = true;
        err(text);
      } else out(text);
    },
    info: (text) => s.screen.write(text + '\n', 'info'),
    exit: null,
  };
  for (const [k, script] of scripts.entries()) {
    const r = parseJs(script);
    if (r.kind === 'error') {
      const f = codeFrame(script, r.pos);
      err(`SyntaxError: ${r.message} (${f.line}:${f.col})\n\n${f.text}\n\n`);
      return 1;
    }
    if (r.kind !== 'ok') {
      ev.info(
        `(the lab reads mongosh commands without running them as JavaScript, so it skips that script)`,
      );
      return 1;
    }
    ev.src = r.src;
    const v = runStatements(ev, r.stmts, script);
    if (failed || v === undefined) return 1;
    if (ev.exit !== null) return ev.exit;
    if (k === scripts.length - 1 && v !== SKIP && !isUndef(v)) {
      if (typeof v === 'object' && v !== null && v.t === 'object' && v.abridged) {
        ev.info(`(${v.abridged})`);
      } else out(formatResult(ev, v) + '\n');
    }
  }
  return 0;
}
