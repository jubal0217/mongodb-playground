import { ADMIN_ROLES, ANY_DATABASE, roleExists, rolesOf } from '../mongod/auth';
import type { Login, Right } from '../mongod/auth';
import { mongodLog } from '../mongod/log';
import type { MongoUser, Role } from '../mongod/store';
import { findUser, openStore, randomHex, randomUuid, storeOf } from '../mongod/store';
import { credential, matches, SALT_BYTES } from '../mongod/scram';
import type { Server } from '../playground';
import type { Ev } from './ev';
import { allow, invalidInput, missingArg, notActedOut, nowMs, reach, serverError } from './ev';
import type { Node, Stmt } from './parse';
import type { Obj, Value } from './value';
import { arr, fromServer, getProp, isArr, isObj, isUndef, obj } from './value';

/** Users, their roles and logging in, as recorded in fixtures/reference/access-control-9.0.9. */

const OK = () => obj([['ok', 1]], true);

const roleDocs = (roles: readonly Role[]): Obj[] =>
  roles.map(({ role, db }) =>
    obj([
      ['role', role],
      ['db', db],
    ]),
  );

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function userDoc(u: MongoUser): Obj {
  const roles = [...u.roles].sort((a, b) => order(b.db, a.db) || order(a.role, b.role));
  return obj([
    ['_id', `${u.db}.${u.user}`],
    ['userId', { t: 'UUID', hex: u.id }],
    ['user', u.user],
    ['db', u.db],
    ['roles', arr(roleDocs(roles))],
    ['mechanisms', arr(['SCRAM-SHA-1', 'SCRAM-SHA-256'])],
  ]);
}

/** Users of a database, or one of them. Everyone may look at their own. */
function usersOf(ev: Ev, db: string, name?: string): Obj[] {
  const server = reach(ev);
  const { login } = ev.sess;
  if (name === undefined || login?.user !== name || login.db !== db) {
    const who: Value =
      name === undefined
        ? 1
        : obj([
            ['user', name],
            ['db', db],
          ]);
    allow(ev, server, 'viewUser', db, () => [['usersInfo', who]]);
  }
  return storeOf(server)
    .users.filter((u) => u.db === db && (name === undefined || u.user === name))
    .map((u) => fromServer(userDoc(u)) as Obj);
}

export const showUsers = (ev: Ev, db: string): Value => arr(usersOf(ev, db), true);

/** `show roles` in the admin database: its built-in roles. */
export function showRoles(ev: Ev, db: string): Value {
  if (db !== 'admin') return notActedOut(ev, 'show roles outside the admin database');
  allow(ev, reach(ev), 'viewRole', db, () => [['rolesInfo', 1]]);
  return fromServer(
    arr(
      ADMIN_ROLES.map((role) =>
        obj([
          ['role', role],
          ['db', db],
          ['isBuiltin', true],
          ['roles', arr([])],
          ['inheritedRoles', arr([])],
        ]),
      ),
    ),
  );
}

/** The right to give or take roles is one in each role's own database. */
const inRoles = (v: Value, db: string): Right[] =>
  isArr(v) ? v.items.map((r) => ['grantRole', isObj(r) ? String(getProp(r, 'db')) : db]) : [];

/** Roles as typed: a name for one of this database, or a document. Throws on one that isn't there. */
function readRoles(v: Value, db: string): Role[] {
  if (!isArr(v)) throw invalidInput('The "roles" property must be an array');
  return v.items.map((item) => {
    const role: Role =
      typeof item === 'string'
        ? { role: item, db }
        : isObj(item)
          ? { role: String(getProp(item, 'role')), db: String(getProp(item, 'db')) }
          : { role: '', db };
    if (!roleExists(role))
      throw serverError(`Could not find role: ${role.role}@${role.db}`, 'RoleNotFound');
    return role;
  });
}

const given = (doc: Obj, key: string): boolean => !isUndef(getProp(doc, key));

/** The password as mongod keeps it. It refuses an empty one while it prepares the text. */
function hash(ev: Ev, password: Value) {
  if (typeof password !== 'string') throw invalidInput('The password must be a string');
  if (!password)
    throw serverError(
      'Error preflighting UTF-8 conversion: U_STRING_NOT_TERMINATED_WARNING',
      'Location50687',
    );
  return credential(password, randomHex(ev.pg, SALT_BYTES));
}

function docArg(v: Value | undefined, method: string): Obj {
  if (v === undefined) throw missingArg(`Database.${method}`);
  if (isObj(v)) return v;
  const type = isArr(v) ? 'array' : v === null ? 'null' : typeof v;
  throw invalidInput(
    `Argument at position 0 must be of type object, got ${type} instead (Database.${method})`,
  );
}

function nameArg(v: Value | undefined, method: string, at = 0): string {
  if (v === undefined) throw missingArg(`Database.${method}`, at);
  if (typeof v === 'string') return v;
  throw invalidInput(
    `Argument at position ${at} must be of type string, got ${typeof v} instead (Database.${method})`,
  );
}

function createUser(ev: Ev, db: string, arg: Value | undefined): Value {
  const doc = docArg(arg, 'createUser');
  for (const key of ['user', 'roles', 'pwd']) {
    if (!given(doc, key)) throw invalidInput(`Missing required property: "${key}"`);
  }
  const server = reach(ev);
  const user = String(getProp(doc, 'user'));
  const wanted = getProp(doc, 'roles');
  allow(
    ev,
    server,
    'createUser',
    db,
    () => [
      ['createUser', user],
      ['pwd', 'xxx'],
      ['roles', wanted],
    ],
    [['createUser', db], ...inRoles(wanted, db)],
  );
  const roles = readRoles(wanted, db);
  const secret = hash(ev, getProp(doc, 'pwd'));
  const store = openStore(server);
  if (findUser(store, user, db))
    throw serverError(`User "${user}@${db}" already exists`, 'Location51003');
  store.users.push({ id: randomUuid(ev.pg), user, db, roles, credential: secret });
  store.usersSince ??= nowMs(ev) / 1000;
  return OK();
}

/** The user a command changes. Throws mongod's error when there is none by that name. */
function existing(server: Server, user: string, db: string): MongoUser {
  const found = findUser(storeOf(server), user, db);
  if (!found) throw serverError(`User '${user}@${db}' not found`, 'UserNotFound');
  return found;
}

function updateUser(ev: Ev, db: string, name: Value | undefined, change: Value | undefined): Value {
  const user = nameArg(name, 'updateUser');
  if (change === undefined || !isObj(change)) throw missingArg('Database.updateUser', 1);
  const server = reach(ev);
  const [pwd, roles] = [getProp(change, 'pwd'), getProp(change, 'roles')];
  allow(
    ev,
    server,
    'changePassword',
    db,
    () => [
      ['updateUser', user],
      ...(isUndef(pwd) ? [] : ([['pwd', 'xxx']] as [string, Value][])),
      ...(isUndef(roles) ? [] : ([['roles', roles]] as [string, Value][])),
    ],
    [
      ...(isUndef(pwd) ? [] : ([['changePassword', db]] as Right[])),
      // New roles take the place of all others, which takes the right in every database.
      ...(isUndef(roles) ? [] : ([['grantRole', ANY_DATABASE]] as Right[])),
    ],
  );
  const u = existing(server, user, db);
  if (!isUndef(roles)) u.roles = readRoles(roles, db);
  if (!isUndef(pwd)) {
    u.credential = hash(ev, pwd);
    delete u.wrongPasswords;
  }
  return OK();
}

function changeRoles(
  ev: Ev,
  db: string,
  method: 'grantRolesToUser' | 'revokeRolesFromUser',
  args: Value[],
): Value {
  const user = nameArg(args[0], method);
  if (args[1] === undefined) throw missingArg(`Database.${method}`, 1);
  const server = reach(ev);
  const wanted = args[1];
  allow(
    ev,
    server,
    'grantRole',
    db,
    () => [
      [method, user],
      ['roles', wanted],
    ],
    inRoles(wanted, db),
  );
  const roles = readRoles(wanted, db);
  const u = existing(server, user, db);
  const others = u.roles.filter((r) => !roles.some((x) => x.role === r.role && x.db === r.db));
  u.roles = method === 'grantRolesToUser' ? [...others, ...roles] : others;
  return OK();
}

function dropUser(ev: Ev, db: string, name: Value | undefined): Value {
  const user = nameArg(name, 'dropUser');
  const server = reach(ev);
  allow(ev, server, 'dropUser', db, () => [['dropUser', user]]);
  existing(server, user, db);
  const store = openStore(server);
  store.users = store.users.filter((u) => u.user !== user || u.db !== db);
  return OK();
}

/**
 * Checks a name and password as mongod does, and logs a failure, as it does, with the reason it
 * keeps from the client.
 */
export function authenticates(
  server: Server,
  { user, db }: Login,
  password: string,
  ms: number,
  conn: number,
): boolean {
  const found = findUser(storeOf(server), user, db);
  if (found && matches(password, found.credential)) {
    found.loggedIn = true;
    delete found.wrongPasswords;
    return true;
  }
  if (found) found.wrongPasswords = (found.wrongPasswords ?? 0) + 1;
  mongodLog(server, ms, 'ACCESS', 5286307, `conn${conn}`, 'Failed to authenticate', {
    client: '127.0.0.1:42302',
    isSpeculative: !!found,
    isClusterMember: false,
    mechanism: 'SCRAM-SHA-256',
    user,
    db,
    error: found
      ? 'AuthenticationFailed: SCRAM authentication failed, storedKey mismatch'
      : `UserNotFound: Could not find user "${user}" for db "${db}"`,
    result: found ? 18 : 11,
  });
  return false;
}

function auth(ev: Ev, db: string, args: Value[]): Value {
  const [first, second] = args;
  const doc = first !== undefined && isObj(first) ? first : null;
  const user = doc ? getProp(doc, 'user') : first;
  const password = doc ? getProp(doc, 'pwd') : (second ?? ev.password);
  if (typeof user !== 'string' || typeof password !== 'string') {
    throw invalidInput(
      'auth expects (username), (username, password), or ({ user: username, pwd: password })',
    );
  }
  const server = reach(ev);
  if (!authenticates(server, { user, db }, password, nowMs(ev), ev.sess.conn))
    throw serverError('Authentication failed.', 'AuthenticationFailed');
  ev.sess.login = { user, db };
  return OK();
}

/** db.runCommand({ connectionStatus: 1 }): who is logged in, and with which roles. */
export function connectionStatus(ev: Ev): Value {
  const server = reach(ev);
  const { login } = ev.sess;
  const roles = [...rolesOf(server, login)].sort(
    (a, b) => order(a.role, b.role) || order(a.db, b.db),
  );
  const who = login
    ? [
        obj([
          ['user', login.user],
          ['db', login.db],
        ]),
      ]
    : [];
  return fromServer(
    obj([
      [
        'authInfo',
        obj([
          ['authenticatedUsers', arr(who)],
          ['authenticatedUserRoles', arr(roleDocs(roles))],
        ]),
      ],
      ['uuid', { t: 'UUID', hex: (ev.sess.lsid ??= randomUuid(ev.pg)) }],
      ['ok', 1],
    ]),
  );
}

/** The methods of `db` for users, or nothing for any other. */
export function userMethod(ev: Ev, db: string, name: string, args: Value[]): Value | undefined {
  switch (name) {
    case 'createUser':
      return createUser(ev, db, args[0]);
    case 'updateUser':
      return updateUser(ev, db, args[0], args[1]);
    case 'changeUserPassword':
      if (args[1] === undefined) throw missingArg('Database.changeUserPassword', 1);
      return updateUser(ev, db, args[0], obj([['pwd', args[1]]]));
    case 'grantRolesToUser':
    case 'revokeRolesFromUser':
      return changeRoles(ev, db, name, args);
    case 'dropUser':
      return dropUser(ev, db, args[0]);
    case 'getUser':
      return usersOf(ev, db, nameArg(args[0], 'getUser'))[0] ?? null;
    case 'getUsers':
      return fromServer(
        obj([
          ['users', arr(usersOf(ev, db))],
          ['ok', 1],
        ]),
      );
    case 'auth':
      return auth(ev, db, args);
    case 'logout':
      reach(ev);
      delete ev.sess.login;
      return OK();
    default:
      return undefined;
  }
}

export const USER_METHODS = [
  'createUser',
  'updateUser',
  'changeUserPassword',
  'grantRolesToUser',
  'revokeRolesFromUser',
  'dropUser',
  'getUser',
  'getUsers',
  'auth',
  'logout',
];

/** Commands with a password in them, which mongosh leaves out of its history. */
export const SENSITIVE = /\b(createUser|auth|updateUser|changeUserPassword|connect|Mongo)\b/;

/** What the lab keeps of a command that worked: of one with a password in it, only the method. */
export const kept = (src: string): string => {
  const [, method] = SENSITIVE.exec(src) ?? [];
  return method ? `${method}(` : src;
};

const ASKS = new Set(['createUser', 'auth', 'updateUser', 'changeUserPassword']);

/**
 * Whether a statement asks for a password. The lab uses it only inside the calls that make a hash
 * of it or compare it with one, so that the password itself is never kept. db.auth(user) asks too.
 */
export function asksPassword(st: Stmt): 'no' | 'yes' | 'elsewhere' {
  let asked = 0;
  let elsewhere = false;
  const visit = (n: Node | null, inside: boolean): void => {
    if (!n) return;
    switch (n.k) {
      case 'call': {
        const { callee, args } = n;
        if (callee.k === 'id' && callee.name === 'passwordPrompt') {
          asked++;
          elsewhere ||= !inside;
          return;
        }
        const method =
          callee.k === 'member' && typeof callee.prop === 'string' ? callee.prop : undefined;
        if (method === 'auth' && args.length === 1 && args[0]!.k !== 'obj') asked++;
        visit(callee, false);
        for (const a of args) visit(a, inside || (!!method && ASKS.has(method)));
        return;
      }
      case 'obj':
        return n.props.forEach(([, v]) => visit(v, inside));
      case 'arr':
        return n.items.forEach((v) => visit(v, false));
      case 'member':
        return visit(n.obj, false);
      case 'new':
        return n.args.forEach((v) => visit(v, false));
      case 'unary':
        return visit(n.arg, false);
      case 'bin':
        visit(n.l, false);
        return visit(n.r, false);
      case 'cond':
        visit(n.test, false);
        visit(n.yes, inside);
        return visit(n.no, inside);
      case 'assign':
        return visit(n.value, false);
    }
  };
  if (st.k === 'expr') visit(st.e, false);
  else for (const [, init] of st.names) visit(init, false);
  return !asked ? 'no' : asked > 1 || elsewhere ? 'elsewhere' : 'yes';
}
