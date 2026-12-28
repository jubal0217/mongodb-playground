import { access, accessControl, rolesOf } from '../mongod/auth';
import type { Collection, Store } from '../mongod/store';
import { databaseSizes, openStore, storeOf } from '../mongod/store';
import type { Server } from '../playground';
import { databases } from '../replset/commands';
import type { Ev } from './ev';
import { inspect } from './inspect';
import { allow, commandText, missingArg, newId, notActedOut, nowMs, reach, SKIP } from './ev';
import { DATABASES, notPrimaryOrSecondary, replicationOn, ShellError } from './server';
import type { Arr, Obj, Value } from './value';
import { arr, asNumber, fromServer, getProp, isArr, isObj, isUndef, obj, setProp } from './value';

/**
 * Documents on a standalone mongod: enough to insert some and read them back, as recorded in
 * fixtures/reference/access-control-9.0.9/documents.txt. On a replica set the lab keeps none yet.
 */

/** The databases a session may see, with their sizes. */
export function databaseList(ev: Ev): [string, number][] {
  const server = reach(ev);
  const { login, target } = ev.sess;
  const local = !!target?.loopback;
  if (access(server, login, local, 'listDatabases', 'admin') === 'log in first')
    allow(ev, server, 'listDatabases', 'admin', () => [['listDatabases', 1]]);
  const set = replicationOn(server);
  if (set && !server.repl?.config) throw notPrimaryOrSecondary();
  const all = set ? databases(ev.pg, server) : databaseSizes(server, nowMs(ev) / 1000, DATABASES);
  if (!accessControl(server)) return all;
  // Without the right to list them all, a user gets the databases it can do something in.
  if (
    rolesOf(server, login).some((r) => /AnyDatabase$|^root$|^cluster(Monitor|Admin)$/.test(r.role))
  )
    return all;
  return all.filter(([db]) => access(server, login, local, 'listCollections', db) === 'yes');
}

const names = (store: Store, db: string): string[] => {
  const own = Object.keys(store.collections)
    .filter((n) => n.startsWith(`${db}.`))
    .map((n) => n.slice(db.length + 1));
  if (db === 'admin') own.push('system.version', ...(store.users.length ? ['system.users'] : []));
  return own.sort();
};

export function collectionNames(ev: Ev, db: string): string[] {
  const server = reach(ev);
  allow(ev, server, 'listCollections', db, () => [
    ['listCollections', 1],
    ['filter', obj([])],
    ['cursor', obj([])],
    ['nameOnly', true],
    ['authorizedCollections', false],
  ]);
  return replicationOn(server) ? [] : names(storeOf(server), db);
}

/** Values in the order MongoDB compares them, for those of one kind. Null when it can't say. */
function compare(a: Value, b: Value): number | null {
  const [x, y] = [asNumber(a), asNumber(b)];
  if (x !== null && y !== null) return x - y;
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === 'object' && typeof b === 'object' && a && b && a.t === b.t) {
    if (a.t === 'Date' && b.t === 'Date') return (a.ms ?? 0) - (b.ms ?? 0);
    if (a.t === 'ObjectId' && b.t === 'ObjectId') return a.hex < b.hex ? -1 : a.hex > b.hex ? 1 : 0;
  }
  return null;
}

const plain = (v: Value): Value =>
  JSON.parse(JSON.stringify(v, (k, x) => (k === 'server' ? undefined : x))) as Value;
const same = (a: Value, b: Value): boolean =>
  compare(a, b) === 0 || JSON.stringify(plain(a)) === JSON.stringify(plain(b));

const field = (doc: Value, path: string): Value =>
  path.split('.').reduce<Value>((v, k) => (isObj(v) ? getProp(v, k) : { t: 'undefined' }), doc);

const OPERATORS: Record<string, (found: Value, want: Value) => boolean> = {
  $eq: (f, w) => equals(f, w),
  $ne: (f, w) => !equals(f, w),
  $gt: (f, w) => (compare(f, w) ?? 0) > 0,
  $gte: (f, w) => (compare(f, w) ?? -1) >= 0,
  $lt: (f, w) => (compare(f, w) ?? 0) < 0,
  $lte: (f, w) => (compare(f, w) ?? 1) <= 0,
  $in: (f, w) => isArr(w) && w.items.some((i) => equals(f, i)),
  $nin: (f, w) => isArr(w) && !w.items.some((i) => equals(f, i)),
  $exists: (f, w) => !isUndef(f) === (w !== false && w !== 0),
};

/** A field equals a value when it is the same, or an array that has it. Null matches no field too. */
const equals = (found: Value, want: Value): boolean =>
  (want === null && isUndef(found)) ||
  same(found, want) ||
  (isArr(found) && found.items.some((i) => same(i, want)));

/** The documents a filter leaves, or the first operator in it the lab doesn't act out. */
function select(docs: readonly Obj[], filter: Value): Obj[] | string {
  if (!isObj(filter)) return [...docs];
  for (const key of filter.keys) {
    if (key.startsWith('$')) return key;
    const want = filter.props[key]!;
    const op =
      isObj(want) && want.keys.find((k) => k.startsWith('$') && !Object.hasOwn(OPERATORS, k));
    if (op) return op;
  }
  const passes = (doc: Obj) =>
    filter.keys.every((key) => {
      const want = filter.props[key]!;
      const found = field(doc, key);
      if (isObj(want) && want.keys[0]?.startsWith('$'))
        return want.keys.every((k) => OPERATORS[k]!(found, want.props[k]!));
      return equals(found, want);
    });
  return docs.filter(passes);
}

/** A copy for the screen, so that a variable holding it can't change what the server has. */
const sent = (doc: Obj): Obj => fromServer(plain(doc)) as Obj;

/**
 * The fields a projection leaves: the ones it names, or all but those, and `_id` unless it says
 * no. Null when it has something the lab doesn't act out.
 */
function project(ev: Ev, docs: Obj[], projection: Value | undefined): Obj[] | null {
  if (projection === undefined || !isObj(projection) || !projection.keys.length) return docs;
  const wants = projection.keys.map((path) => {
    const v = projection.props[path]!;
    return { path, on: typeof v === 'boolean' ? v : asNumber(v) === null ? null : !!asNumber(v) };
  });
  const odd = wants.find((w) => w.on === null || /\$/.test(w.path));
  if (odd) {
    notActedOut(ev, `${odd.path} in a projection`);
    return null;
  }
  const fields = wants.filter((w) => w.path !== '_id');
  const keep = (fields[0] ?? wants[0]!).on!;
  const other = fields.find((w) => w.on !== keep);
  if (other) {
    const [is, isnt] = keep ? ['inclusion', 'exclusion'] : ['exclusion', 'inclusion'];
    throw new ShellError(
      'MongoServerError',
      `Cannot do ${isnt} on field ${other.path} in ${is} projection`,
    );
  }
  const id = wants.find((w) => w.path === '_id')?.on ?? true;
  const pick = (doc: Obj, at: string): Obj => {
    const out = obj([], true);
    for (const key of doc.keys) {
      const path = at + key;
      const v = doc.props[key]!;
      const named = path === '_id' ? id === keep : fields.some((f) => f.path === path);
      const inside = fields.some((f) => f.path.startsWith(`${path}.`));
      if (named ? keep : path === '_id' ? id : !keep && !inside) setProp(out, key, v);
      else if (inside && isObj(v)) setProp(out, key, pick(v, `${path}.`));
      else if (inside && !keep) setProp(out, key, v);
    }
    return out;
  };
  return docs.map((d) => pick(d, ''));
}

interface Place {
  ev: Ev;
  server: Server;
  db: string;
  name: string;
}

const inPlace = (p: Place): Collection | undefined =>
  storeOf(p.server).collections[`${p.db}.${p.name}`];

/** The document as the server stores it: `_id` first, made up when there is none. */
function insert(p: Place, docs: Obj[], many = false): Value[] {
  const stored = docs.map((d) => {
    const id = getProp(d, '_id');
    const own = plain(d) as Obj;
    const _id: Value = isUndef(id) ? { t: 'ObjectId', hex: newId(p.ev) } : id;
    return obj([
      ['_id', _id],
      ...own.keys.filter((k) => k !== '_id').map((k): [string, Value] => [k, own.props[k]!]),
    ]);
  });
  allow(p.ev, p.server, 'insert', p.db, () => [
    ['insert', p.name],
    ['documents', arr(docs.map((d, k) => withIdLast(d, getProp(stored[k]!, '_id'))))],
    ['ordered', true],
  ]);
  const { collections } = openStore(p.server);
  const c = (collections[`${p.db}.${p.name}`] ??= { docs: [], since: nowMs(p.ev) / 1000 });
  const ids: Value[] = [];
  for (const d of stored) {
    const id = getProp(d, '_id');
    if (c.docs.some((x) => same(getProp(x, '_id'), id))) {
      const why = `E11000 duplicate key error collection: ${p.db}.${p.name} index: _id_ dup key: { _id: ${commandText(id)} }`;
      throw many ? bulkError(p.ev, why, ids, d) : new ShellError('MongoServerError', why);
    }
    c.docs.push(d);
    ids.push(id);
  }
  return ids;
}

/** The error of insertMany(), which says how far it got: documents before the failed one stay. */
function bulkError(ev: Ev, errmsg: string, ids: Value[], op: Obj): ShellError {
  const counts = ['matched', 'modified', 'deleted', 'upserted'].map((name): [string, Value] => [
    `${name}Count`,
    0,
  ]);
  const result = obj([
    ['insertedCount', ids.length],
    ...counts,
    ['upsertedIds', obj([])],
    ['insertedIds', obj(ids.map((id, k) => [String(k), id]))],
  ]);
  const error = obj([
    [
      'err',
      obj([
        ['index', ids.length],
        ['code', 11000],
        ['errmsg', errmsg],
        ['errInfo', { t: 'undefined' }],
        ['op', op],
      ]),
    ],
  ]);
  return new ShellError('MongoBulkWriteError', errmsg, undefined, undefined, [
    `Result: BulkWriteResult ${inspect(result, { deep: true, uri: ev.sess.uri })}`,
    `Write Errors: [\n${inspect(error, { deep: true, uri: ev.sess.uri })
      .replace(/^/, 'WriteError ')
      .replace(/^/gm, '  ')}\n]`,
  ]);
}

/** mongosh adds the `_id` it made at the end of the document it sends. */
function withIdLast(doc: Obj, id: Value): Obj {
  const copy = plain(doc) as Obj;
  if (isUndef(getProp(copy, '_id'))) setProp(copy, '_id', id);
  return copy;
}

/** A page of results: mongosh prints 20 and keeps the rest for `it`. */
export const PAGE = 20;

/** What find() gives: an array that knows it is a cursor, so that it prints a page at a time. */
export const isCursor = (v: Value): v is Arr => isArr(v) && !!v.cursor;

export function cursorMethod(ev: Ev, cursor: Arr, name: string, args: Value[]): Value {
  switch (name) {
    case 'toArray':
      return arr(cursor.items, true);
    case 'pretty':
      return cursor;
    case 'limit':
    case 'skip': {
      const { all = [], limit = 0, skip = 0 } = cursor.cursor!;
      // The server skips first and then limits, in whichever order they were called.
      const next = { all, limit, skip, [name]: Math.abs(asNumber(args[0] ?? 0) ?? 0) };
      const items = all.slice(next.skip, next.limit ? next.skip + next.limit : undefined);
      return { ...cursor, items, cursor: next };
    }
    default:
      return notActedOut(ev, `find().${name}()`);
  }
}

/** The rest of the aggregate command countDocuments() sends. */
const counting = (filter: Value): [string, Value][] => [
  [
    'pipeline',
    arr([
      obj([['$match', filter]]),
      obj([
        [
          '$group',
          obj([
            ['_id', 1],
            ['n', obj([['$sum', 1]])],
          ]),
        ],
      ]),
    ]),
  ],
  ['cursor', obj([])],
];

/** The methods of a collection the lab acts out, or a dim line for the others. */
export function collectionMethod(
  ev: Ev,
  db: string,
  name: string,
  method: string,
  args: Value[],
): Value {
  const server = reach(ev);
  if (replicationOn(server)) {
    ev.info(
      `(the lab doesn't keep data on a replica set yet, so it doesn't act out db.${name}.${method}())`,
    );
    return SKIP;
  }
  const p: Place = { ev, server, db, name };
  const filter = args[0] ?? obj([]);
  const found = (command: string): Obj[] | null => {
    allow(ev, server, 'find', db, () => [
      [command, name],
      ...(command === 'find' ? ([['filter', filter]] as [string, Value][]) : counting(filter)),
    ]);
    const docs = select(inPlace(p)?.docs ?? [], filter);
    if (typeof docs !== 'string') return docs;
    notActedOut(ev, `${docs} in a query`);
    return null;
  };
  if (name.startsWith('system.')) return notActedOut(ev, `db.${name}.${method}()`);
  switch (method) {
    case 'find': {
      const docs = found('find')?.map(sent);
      const all = docs && project(ev, docs, args[1]);
      return all ? { ...arr(all, true), cursor: { all } } : SKIP;
    }
    case 'findOne': {
      const docs = found('find')?.slice(0, 1).map(sent);
      const all = docs && project(ev, docs, args[1]);
      return all ? (all[0] ?? null) : SKIP;
    }
    case 'countDocuments':
      return found('aggregate')?.length ?? SKIP;
    case 'estimatedDocumentCount':
      allow(ev, server, 'find', db, () => [['count', name]]);
      return inPlace(p)?.docs.length ?? 0;
    case 'insertOne': {
      const doc = args[0];
      if (doc === undefined) throw missingArg('Collection.insertOne');
      if (!isObj(doc)) return notActedOut(ev, 'db.collection.insertOne() without a document');
      const [id] = insert(p, [doc]);
      return fromServer(
        obj([
          ['acknowledged', true],
          ['insertedId', id!],
        ]),
      );
    }
    case 'insertMany': {
      const docs = args[0];
      if (docs === undefined) throw missingArg('Collection.insertMany');
      if (!isArr(docs) || !docs.items.every(isObj))
        throw new ShellError(
          'MongoInvalidArgumentError',
          'Argument "docs" must be an array of documents',
        );
      if (!docs.items.length)
        throw new ShellError(
          'MongoInvalidArgumentError',
          'Invalid BulkOperation, Batch cannot be empty',
        );
      const ids = insert(p, docs.items, true);
      return fromServer(
        obj([
          ['acknowledged', true],
          ['insertedIds', obj(ids.map((id, k) => [String(k), id]))],
        ]),
      );
    }
    case 'drop':
      allow(ev, server, 'dropCollection', db, () => [['drop', name]]);
      delete openStore(server).collections[`${db}.${name}`];
      return true;
    default:
      return notActedOut(ev, `db.${name}.${method}()`);
  }
}
