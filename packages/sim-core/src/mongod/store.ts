import type { Obj } from '../mongosh/value';
import type { Playground, Server } from '../playground';
import { nextRandom } from '../rng';
import type { Credential } from './scram';

/**
 * What a data directory holds besides MongoDB's own files: users and documents. They outlast a
 * restart of mongod, and go when the directory is emptied. Only a standalone keeps documents.
 */
export interface Store {
  users: MongoUser[];
  /** By `db.collection`. */
  collections: Record<string, Collection>;
  /** When the first user was created, in seconds since 1970. */
  usersSince?: number;
}

export interface Role {
  role: string;
  db: string;
}

export interface MongoUser {
  /** The UUID mongod gives a user, in hex. */
  id: string;
  user: string;
  /** The database it was created in, which is where it logs in. */
  db: string;
  roles: Role[];
  credential: Credential;
  /** It has logged in since it was created, for the scenarios' checks. */
  loggedIn?: boolean;
  /** How many times in a row a login gave the wrong password. */
  wrongPasswords?: number;
}

export interface Collection {
  docs: Obj[];
  /** When it was created, in seconds since 1970. */
  since: number;
}

export const EMPTY: Store = { users: [], collections: {} };

/** The running mongod's store, for reading. */
export const storeOf = (sv: Server): Store => sv.mongodStore?.[sv.mongod!.dbPath] ?? EMPTY;

/** The same, made if there is none yet, for writing. */
export const openStore = (sv: Server): Store =>
  ((sv.mongodStore ??= {})[sv.mongod!.dbPath] ??= { users: [], collections: {} });

export const findUser = (store: Store, user: string, db: string): MongoUser | undefined =>
  store.users.find((u) => u.user === user && u.db === db);

export function randomHex(pg: Playground, bytes: number): string {
  let out = '';
  for (let i = 0; i < bytes * 2; i++) out += Math.floor(nextRandom(pg) * 16).toString(16);
  return out;
}

/** A version 4 UUID in hex, without dashes. */
export function randomUuid(pg: Playground): string {
  const h = randomHex(pg, 16);
  return `${h.slice(0, 12)}4${h.slice(13, 16)}${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17)}`;
}

const KIB = 1024;
/** WiredTiger writes a checkpoint every 60 seconds, and only then do the files take their size. */
const CHECKPOINT = 60;

/**
 * The databases with their sizes. A new collection and its index take 4 KiB each until the first
 * checkpoint and 20 KiB after it, as recorded; bigger collections aren't sized.
 */
export function databaseSizes(
  sv: Server,
  now: number,
  own: readonly [string, number][],
): [string, number][] {
  const store = storeOf(sv);
  const saved = (since: number) =>
    now - since >= CHECKPOINT || since * 1000 < (sv.mongod?.started ?? 0);
  const sizes = new Map(own);
  if (store.usersSince !== undefined)
    sizes.set('admin', (saved(store.usersSince) ? 100 : 20) * KIB);
  for (const [name, { since }] of Object.entries(store.collections)) {
    const db = name.slice(0, name.indexOf('.'));
    sizes.set(db, (sizes.get(db) ?? 0) + (saved(since) ? 40 : 8) * KIB);
  }
  return [...sizes].sort(([a], [b]) => (a < b ? -1 : 1));
}
