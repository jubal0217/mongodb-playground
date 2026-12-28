import type { Server } from '../playground';
import type { Role, Store } from './store';
import { findUser, storeOf } from './store';

/**
 * Access control as mongod 9.0 applies it to the commands the lab acts out: what each built-in
 * role allows (the docs' Built-In Roles page), who is logged in, and the localhost exception.
 */

export type Action =
  | 'find'
  | 'insert'
  | 'dropCollection'
  | 'listCollections'
  | 'viewUser'
  | 'createUser'
  | 'dropUser'
  | 'changePassword'
  | 'grantRole'
  | 'viewRole'
  | 'shutdown'
  | 'getCmdLineOpts'
  | 'getLog'
  | 'serverStatus'
  | 'listDatabases'
  | 'replSet';

const READ: Action[] = ['find', 'listCollections'];
const WRITE: Action[] = [...READ, 'insert', 'dropCollection'];
const ADMIN: Action[] = ['listCollections', 'dropCollection'];
const USERS: Action[] = [
  'viewUser',
  'createUser',
  'dropUser',
  'changePassword',
  'grantRole',
  'viewRole',
];
const MONITOR: Action[] = ['getCmdLineOpts', 'getLog', 'serverStatus', 'listDatabases'];
const ALL: Action[] = [...WRITE, ...USERS, ...MONITOR, 'shutdown', 'replSet'];

/** Roles of one database: what they allow in it. */
const ON_ONE: Record<string, Action[]> = {
  read: READ,
  readWrite: WRITE,
  dbAdmin: ADMIN,
  userAdmin: USERS,
  dbOwner: [...WRITE, ...USERS],
  enableSharding: [],
};

/** Roles only the admin database has: what they allow in every database, and on the server. */
const ON_ALL: Record<string, { anywhere?: Action[]; server?: Action[] }> = {
  readAnyDatabase: { anywhere: READ, server: ['listDatabases'] },
  readWriteAnyDatabase: { anywhere: WRITE, server: ['listDatabases'] },
  dbAdminAnyDatabase: { anywhere: ADMIN, server: ['listDatabases'] },
  userAdminAnyDatabase: { anywhere: USERS, server: ['listDatabases'] },
  clusterMonitor: { server: [...MONITOR, 'replSet'] },
  clusterManager: { server: ['replSet'] },
  hostManager: { server: ['shutdown'] },
  clusterAdmin: { server: [...MONITOR, 'shutdown', 'replSet'] },
  root: { anywhere: ALL, server: ALL },
  __system: { anywhere: ALL, server: ALL },
  // The lab has nothing these would allow.
  backup: {},
  restore: {},
  directShardOperations: {},
  searchCoordinator: {},
  __queryableBackup: {},
};

/** The admin database's roles, in the order mongod 9.0.9 lists them. */
export const ADMIN_ROLES = [
  '__queryableBackup',
  'directShardOperations',
  'readAnyDatabase',
  'searchCoordinator',
  'restore',
  'dbAdmin',
  'readWrite',
  'userAdmin',
  'read',
  'dbOwner',
  '__system',
  'userAdminAnyDatabase',
  'root',
  'enableSharding',
  'clusterMonitor',
  'dbAdminAnyDatabase',
  'hostManager',
  'clusterAdmin',
  'clusterManager',
  'readWriteAnyDatabase',
  'backup',
];

export const roleExists = ({ role, db }: Role): boolean =>
  Object.hasOwn(ON_ONE, role) || (db === 'admin' && Object.hasOwn(ON_ALL, role));

/** mongod's own databases, which the roles for any database leave out. */
const OWN = ['local', 'config'];

function allows({ role, db }: Role, action: Action, on: string): boolean {
  if (Object.hasOwn(ON_ONE, role)) return db === on && ON_ONE[role]!.includes(action);
  const { anywhere = [], server = [] } = ON_ALL[role] ?? {};
  return (
    server.includes(action) ||
    (anywhere.includes(action) && (role === 'root' || role === '__system' || !OWN.includes(on)))
  );
}

/** Something to do, and the database to do it in. */
export type Right = [action: Action, db: string];

/** For a right in every database: no role of one database has it. */
export const ANY_DATABASE = '';

/** Who a mongosh session is logged in as. */
export interface Login {
  user: string;
  db: string;
}

/** On with security.authorization, and also with a keyFile unless authorization is off. */
export function accessControl(sv: Server): boolean {
  const { 'security.authorization': on, 'security.keyFile': key } = sv.mongod?.options ?? {};
  return on === 'enabled' || (!!key && on === undefined);
}

/** Before the first user exists, a connection from the server itself may create one. */
export const localhostException = (store: Store, local: boolean): boolean =>
  local && !store.users.length;

export const rolesOf = (sv: Server, login: Login | undefined): Role[] =>
  (login && findUser(storeOf(sv), login.user, login.db)?.roles) || [];

/** Whether a command that takes `action` may run on a database. */
export type Access = 'yes' | 'log in first' | 'not allowed';

export function access(
  sv: Server,
  login: Login | undefined,
  local: boolean,
  action: Action,
  db: string,
): Access {
  if (!accessControl(sv)) return 'yes';
  if (!login) {
    if (!localhostException(storeOf(sv), local)) return 'log in first';
    return action === 'listDatabases' ||
      action === 'replSet' ||
      action === 'grantRole' ||
      (action === 'createUser' && db === 'admin')
      ? 'yes'
      : 'not allowed';
  }
  return rolesOf(sv, login).some((r) => allows(r, action, db)) ? 'yes' : 'not allowed';
}
