import { HELP, ensureDir, evalScripts, greeting } from '../mongosh/repl';
import type { MongoshSession } from '../mongosh/repl';
import {
  accept,
  dial,
  MONGOSH_VERSION,
  objectIdHex,
  resolveTarget,
  ShellError,
  startError,
} from '../mongosh/server';
import type { Target } from '../mongosh/server';
import { formatError } from '../mongosh/repl';
import { invalidInput } from '../mongosh/ev';
import { authenticates } from '../mongosh/users';
import type { Login } from '../mongod/auth';
import { storeOf } from '../mongod/store';
import { setsOf } from '../replset/set';
import { connect } from '../net';
import type { Server } from '../playground';
import type { Call } from '../shell/run';
import { now } from '../time';

/** mongosh 2.14.3, recorded in fixtures/reference/mongosh-2.14.3. */

/** Options mongosh knows, from its --help text; the lab acts out only some of them. */
const KNOWN = new Set([...HELP.usage.matchAll(/(?:^|\s)(--[\w-]+|-\w)\b/gm)].map((m) => m[1]!));
const WITH_ARG = new Set(
  [...HELP.usage.matchAll(/(--[\w-]+|-\w)(?:, (--[\w-]+))? \[arg\]/g)].flatMap((m) =>
    m[2] ? [m[1]!, m[2]] : [m[1]!],
  ),
);

interface Args {
  help: boolean;
  version: boolean;
  quiet: boolean;
  nodb: boolean;
  shell: boolean;
  eval: string[];
  host?: string;
  port?: string;
  spec?: string;
  username?: string;
  password?: string;
  authDb?: string;
  /** Options the lab doesn't act out, by name, and script file arguments. */
  other: string[];
  unknown?: string;
}

function parseArgs(argv: string[]): Args {
  const a: Args = {
    help: false,
    version: false,
    quiet: false,
    nodb: false,
    shell: false,
    eval: [],
    other: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i]!;
    if (!word.startsWith('-') || word === '-') {
      if (a.spec === undefined) a.spec = word;
      else a.other.push(word);
      continue;
    }
    const eq = word.indexOf('=');
    const name = eq > 0 ? word.slice(0, eq) : word;
    let value: string | undefined = eq > 0 ? word.slice(eq + 1) : undefined;
    if (!KNOWN.has(name)) {
      a.unknown ??= name;
      continue;
    }
    if (value === undefined && WITH_ARG.has(name)) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('-')) {
        value = next;
        i++;
      }
    }
    switch (name) {
      case '-h':
      case '--help':
        a.help = true;
        break;
      case '--version':
        a.version = true;
        break;
      case '--quiet':
        a.quiet = true;
        break;
      case '--nodb':
        a.nodb = true;
        break;
      case '--shell':
        a.shell = true;
        break;
      case '--norc':
      case '--deep-inspect':
      case '--retryWrites':
        break;
      case '--eval':
        if (value !== undefined) a.eval.push(value);
        break;
      case '--host':
        a.host = value;
        break;
      case '--port':
        a.port = value;
        break;
      case '-u':
      case '--username':
        a.username = value;
        break;
      case '-p':
      case '--password':
        a.password = value;
        break;
      case '--authenticationDatabase':
        a.authDb = value;
        break;
      case '--authenticationMechanism':
        if (value !== undefined && !/^SCRAM-SHA-(1|256)$/.test(value)) a.other.push(name);
        break;
      default:
        a.other.push(name);
    }
  }
  return a;
}

/** Where to connect and who as. `uri` is the connection string as mongosh shows it. */
interface Connection {
  uri: string;
  host: string;
  port: string;
  db: string;
  user?: { name: string; password?: string; db: string };
}

/** The connection string, as arg-parser's generateUri() builds it. */
function connectionString(a: Args): Connection | ShellError {
  let host = '127.0.0.1';
  let port = '27017';
  let db = '';
  let query = '';
  let direct = true;
  if (a.host) {
    if (/[^a-zA-Z0-9.:[\]_-]/.test(a.host)) {
      const bad = /[^a-zA-Z0-9.:[\]_-]/.exec(a.host)![0];
      return new ShellError(
        'MongoshInvalidInputError',
        `[COMMON-10001] The --host argument contains an invalid character: ${bad}`,
      );
    }
    [host, port] = a.host.includes(':')
      ? [a.host.split(':')[0]!, a.host.split(':')[1]!]
      : [a.host, port];
  }
  if (a.port) port = a.port;
  const spec = a.spec;
  if (spec?.startsWith('mongodb://')) {
    if (a.host || a.port) {
      return new ShellError(
        'MongoshInvalidInputError',
        '[COMMON-10001] If a full URI is provided, you cannot also specify --host or --port',
      );
    }
    const m = /^mongodb:\/\/(?:([^:@/?]*)(?::([^@/?]*))?@)?([^/?@]+)\/?([^?]*)(?:\?(.*))?$/.exec(
      spec,
    );
    if (!m)
      return new ShellError(
        'MongoParseError',
        'Invalid scheme, expected connection string to start with "mongodb://" or "mongodb+srv://"',
      );
    const hostPort = m[3]!;
    [host, port] = hostPort.includes(':')
      ? [hostPort.split(':')[0]!, hostPort.split(':')[1]!]
      : [hostPort, ''];
    db = m[4] ?? '';
    query = m[5] ?? '';
    const names = query.split('&').map((q) => q.split('=')[0]);
    direct = !['replicaSet', 'directConnection', 'loadBalanced'].some((n) => names.includes(n));
    const user = login(
      a,
      db,
      unescaped(m[1]),
      unescaped(m[2]),
      /(?:^|&)authSource=([^&]+)/.exec(query)?.[1],
    );
    const uri = `mongodb://${user ? CREDENTIALS : ''}${hostPort}/${db}`;
    const extra: string[] = query ? [query] : [];
    if (direct) extra.push('directConnection=true');
    return { uri: withParams(uri, extra, host, a.authDb), host, port: port || '27017', db, user };
  } else if (spec !== undefined) {
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]+)(?::(\d+))?(?:\/(\S*))?$/.exec(spec);
    if (!m) {
      if (/[/\\. "$]/.test(spec)) {
        return new ShellError('MongoshInvalidInputError', `[COMMON-10001] Invalid URI: ${spec}`);
      }
      db = spec;
    } else if (!m[2] && !m[3] && !m[1]!.includes('.')) db = m[1]!;
    else {
      host = m[1]!;
      if (m[2]) port = m[2];
      db = m[3] ?? '';
    }
  }
  const user = login(a, db);
  const uri = `mongodb://${user ? CREDENTIALS : ''}${host}:${port}/${encodeURIComponent(db)}`;
  return { uri: withParams(uri, ['directConnection=true'], host, a.authDb), host, port, db, user };
}

/** What mongosh prints in place of a name and password. */
const CREDENTIALS = '<credentials>@';

const unescaped = (text?: string) => {
  try {
    return text && decodeURIComponent(text);
  } catch {
    return text;
  }
};

/**
 * Who to log in as. The user is looked up in --authenticationDatabase, else authSource, else the
 * database in the connection string, else admin.
 */
function login(
  a: Args,
  db: string,
  name = a.username,
  password = a.password,
  source?: string,
): Connection['user'] {
  return name ? { name, password, db: a.authDb ?? (source || db || 'admin') } : undefined;
}

/** mongosh adds a 2-second server selection timeout for localhost, then its appName. */
function withParams(uri: string, params: string[], host: string, authDb?: string): string {
  const all = [...params];
  if (
    (host === 'localhost' || host === '127.0.0.1') &&
    !all.some((p) => p.includes('serverSelectionTimeoutMS'))
  ) {
    all.push('serverSelectionTimeoutMS=2000');
  }
  if (authDb) all.push(`authSource=${authDb}`);
  all.push(`appName=mongosh+${MONGOSH_VERSION}`);
  return `${uri}?${all.join('&')}`;
}

/** Runs mongosh. `typed` is the password from its own question, which it asks when -u has none. */
export function mongosh(c: Call, typed?: string): number {
  const a = parseArgs(c.argv.slice(1));
  if (a.unknown) {
    c.err(
      `MongoshUnimplementedError: [COMMON-10001]   Error parsing command line: unrecognized option: ${a.unknown}\n        ${HELP.usage}`,
    );
    return 1;
  }
  if (a.help) {
    c.out(HELP.usage);
    return 0;
  }
  if (a.version) {
    c.out(`${MONGOSH_VERSION}\n`);
    return 0;
  }
  if (a.other.length) {
    const what = a.other[0]!;
    c.info(
      what.startsWith('-')
        ? `(the lab doesn't act out mongosh ${what} yet)`
        : `(the lab doesn't run script files: mongosh ${what})`,
    );
    return 1;
  }
  const cs = a.nodb ? null : connectionString(a);
  const who = cs instanceof ShellError ? undefined : cs?.user;
  if (cs && !who && a.password !== undefined) {
    c.err(
      `${formatError(invalidInput("Invalid connection information: Password specified but no username provided (did you mean '--port' instead of '-p'?)"), false)}\n`,
    );
    return 1;
  }
  if (who && who.password === undefined) {
    if (typed === undefined) {
      c.ctl.ask = {
        ask: { kind: 'login', argv: c.argv, user: c.user },
        prompt: 'Enter password: ',
      };
      return 0;
    }
    who.password = typed;
  }
  const pg = c.s.playground;
  const client = c.s.host as Server;
  const user = c.user;
  const home = user === 'root' ? '/root' : `/home/${user}`;
  const interactive = a.eval.length === 0 || a.shell;
  const banner = interactive && !a.quiet;
  ensureDir(client, { home, user });

  const logId = objectIdHex(pg, now(pg));
  if (banner) c.out(`Current Mongosh Log ID:\t${logId}\n`);

  const sess: MongoshSession = {
    user,
    home,
    uri: '',
    target: null,
    db: 'test',
    pid: null,
    conn: 0,
    vars: {},
    pending: null,
    history: [],
    lastId: logId.slice(8),
  };
  let server: Server | null = null;
  if (cs) {
    if (cs instanceof ShellError) {
      c.err(formatError(cs, false) + '\n');
      return 1;
    }
    sess.uri = cs.uri;
    sess.db = cs.db || 'test';
    if (banner) c.out(`Connecting to:\t\t${cs.uri}\n`);
    if (!/^\d+$/.test(cs.port) || Number(cs.port) > 65535) {
      c.err(`MongoRuntimeError: Unable to parse ${cs.host}:${cs.port} with URL\n`);
      return 1;
    }
    const selectMs = Number(/[?&]serverSelectionTimeoutMS=(\d+)/.exec(cs.uri)?.[1] ?? 30000);
    const rsName = /[?&]replicaSet=([^&]+)/.exec(cs.uri)?.[1];
    if (rsName) {
      // A replica set connection string: the driver looks for the set's primary.
      const k = setsOf(pg)[rsName]?.primary ?? null;
      const primary = k !== null ? pg.servers[k]! : null;
      const port = Number(cs.port) || 27017;
      if (!primary?.mongod || connect(pg, client, primary, port) !== 'ok') {
        pg.clock += selectMs / 1000;
        c.err(`MongoServerSelectionError: Server selection timed out after ${selectMs} ms\n`);
        return 1;
      }
      server = primary;
      accept(server);
      sess.conn = accept(server);
      sess.pid = server.mongod!.pid;
      sess.rs = rsName;
      sess.target = {
        host: cs.host.split(',')[0]!,
        ip: primary.ip,
        port,
        server: k,
        loopback: false,
        selectMs,
      };
    }
    const t = rsName ? null : resolveTarget(pg, client, cs.host, Number(cs.port), selectMs);
    if (t === null) {
      // Connected above.
    } else {
      if (t instanceof ShellError) {
        c.err(formatError(t, false) + '\n');
        c.note(
          `${cs.host} isn't in this server's /etc/hosts, and the lab has no DNS for it.`,
          'info',
        );
        return 1;
      }
      const d = dial(pg, client, t);
      if (d.outcome !== 'ok' || !d.server?.mongod) {
        const { error, wait } = startError(t, d.outcome === 'ok' ? 'refused' : d.outcome);
        pg.clock += wait;
        c.err(formatError(error, false) + '\n');
        connectNote(c, t, d.server, d.outcome);
        return 1;
      }
      server = d.server;
      accept(server);
      sess.conn = accept(server);
      sess.pid = server.mongod!.pid;
      sess.target = t;
    }
  }
  if (who && server) {
    const login = { user: who.name, db: who.db };
    if (!authenticates(server, login, who.password!, now(pg) * 1000, sess.conn)) {
      c.err('MongoServerError: Authentication failed.\n');
      loginNote(c, server, login);
      return 1;
    }
    sess.login = login;
  }

  if (!interactive) {
    return evalScripts(c.s, client, sess, a.eval, c.out, c.err);
  }
  if (a.eval.length) {
    const status = evalScripts(c.s, client, sess, a.eval, c.out, c.err);
    if (status !== 0) return status;
  }
  if (!a.quiet) c.out(greeting(client, sess, server));
  c.ctl.mongosh = sess;
  return 0;
}

/** Why a login failed. mongod doesn't tell the client, and its log does. */
function loginNote(c: Call, server: Server, { user, db }: Login): void {
  const { users } = storeOf(server);
  const elsewhere = users.find((u) => u.user === user);
  c.note(
    users.some((u) => u.user === user && u.db === db)
      ? `There is a user ${user} in the ${db} database, so the password is wrong.`
      : elsewhere
        ? `The ${db} database has no user ${user}. It was created in ${elsewhere.db}, so log in there: --authenticationDatabase ${elsewhere.db}`
        : `This server has no user ${user}. A user has to be created before it can log in.`,
  );
}

function connectNote(c: Call, t: Target, server: Server | null, outcome: string): void {
  const where = server ? server.name : t.host;
  if (outcome === 'refused') {
    if (!server?.mongod) {
      c.note(
        `Nothing is listening on ${t.ip}:${t.port}: mongod isn't running on ${where}. sudo systemctl start mongod starts it.`,
        'info',
      );
    } else {
      c.note(
        `mongod on ${where} listens only on ${server.mongod.listen.join(', ')}. Its bindIp in /etc/mongod.conf decides that; restart mongod after changing it.`,
        'info',
      );
    }
  } else if (outcome === 'no-route' && server) {
    c.note(
      `${where}'s firewall rejected the connection: port ${t.port} isn't open for this server's address there. mongosh kept trying until server selection gave up after 30 seconds.`,
      'info',
    );
  } else if (outcome === 'no-route') {
    c.note(`No server in this lab has the address ${t.ip}.`, 'info');
  } else if (outcome === 'timeout') {
    c.note(
      `Something on ${where} dropped the connection without an answer, so mongosh waited the full 30 seconds. A DROP rule or panic mode in firewalld does that.`,
      'info',
    );
  }
}
