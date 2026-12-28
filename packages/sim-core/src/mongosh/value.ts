/**
 * Values in the lab's mongosh. Plain JSON, so variables survive a save and reload of the lab.
 * Numbers JSON can't hold (-0, NaN, Infinity) and `undefined` get a tag of their own.
 */
export type Value = null | boolean | string | number | Special;

export type Special = Undef | OddNumber | Obj | Arr | Bson | Api | Fn;

export interface Undef {
  t: 'undefined';
}

export interface OddNumber {
  t: 'number';
  v: 'NaN' | 'Infinity' | '-Infinity' | '-0';
}

/**
 * An object. `keys` keeps JavaScript's property order: integer keys ascending, then the others
 * in the order they were added. `server` marks a document that came back from the server: in an
 * interactive session mongosh prints each of those with its own inspect call.
 */
export interface Obj {
  t: 'object';
  keys: string[];
  props: Record<string, Value>;
  server?: boolean;
  /**
   * Only part of what the server sent (serverStatus without none: 1): fields can be read from
   * it, but printed whole it gets the lab's dim line instead, naming what's left out.
   */
  abridged?: string;
}

export interface Arr {
  t: 'array';
  items: Value[];
  server?: boolean;
  /** What find() gives: mongosh prints a page of it at a time. It keeps all it found for skip(). */
  cursor?: { all: Value[]; limit?: number; skip?: number };
}

export type Bson =
  | { t: 'ObjectId'; hex: string }
  | { t: 'Long'; v: string }
  | { t: 'Int32'; v: number }
  | { t: 'Double'; v: number }
  | { t: 'Decimal128'; v: string }
  | { t: 'Timestamp'; time: number; inc: number }
  /** A Date; `ms` is null for an invalid one. */
  | { t: 'Date'; ms: number | null }
  | { t: 'MinKey' }
  | { t: 'MaxKey' }
  | { t: 'UUID'; hex: string }
  | { t: 'Binary'; base64: string; sub: number };

/** One of mongosh's own objects: `db`, `rs`, the connection, a collection. */
export interface Api {
  t: 'api';
  kind: 'db' | 'rs' | 'mongo' | 'collection';
  /** The database it belongs to. */
  db?: string;
  /** A collection's name. */
  name?: string;
}

/** A mongosh function, named but not called, like `rs.status` without the parentheses. */
export interface Fn {
  t: 'function';
  /** What it is called on (`db`, `rs`, the connection), or nothing for a global. */
  self?: Api;
  name: string;
}

export const UNDEFINED: Undef = { t: 'undefined' };

export const isObj = (v: Value): v is Obj =>
  typeof v === 'object' && v !== null && v.t === 'object';
export const isArr = (v: Value): v is Arr => typeof v === 'object' && v !== null && v.t === 'array';
export const isUndef = (v: Value): v is Undef =>
  typeof v === 'object' && v !== null && v.t === 'undefined';

/** A number as a value, keeping -0, NaN and the infinities. */
export function num(n: number): Value {
  if (Number.isNaN(n)) return { t: 'number', v: 'NaN' };
  if (n === Infinity) return { t: 'number', v: 'Infinity' };
  if (n === -Infinity) return { t: 'number', v: '-Infinity' };
  if (Object.is(n, -0)) return { t: 'number', v: '-0' };
  return n;
}

/** The JavaScript number a value holds, if it is one. */
export function asNumber(v: Value): number | null {
  if (typeof v === 'number') return v;
  if (typeof v === 'object' && v !== null && v.t === 'number') {
    return v.v === '-0' ? -0 : Number(v.v);
  }
  return null;
}

/** An array index key, which JavaScript lists first, in numeric order. */
const INDEX = /^(0|[1-9]\d*)$/;
const isIndex = (k: string) => INDEX.test(k) && Number(k) < 4294967295;

export function setProp(o: Obj, key: string, value: Value): void {
  if (!Object.hasOwn(o.props, key)) {
    if (isIndex(key)) {
      const n = Number(key);
      let at = 0;
      while (at < o.keys.length && isIndex(o.keys[at]!) && Number(o.keys[at]) < n) at++;
      o.keys.splice(at, 0, key);
    } else o.keys.push(key);
  }
  o.props[key] = value;
}

export function getProp(o: Obj, key: string): Value {
  return Object.hasOwn(o.props, key) ? o.props[key]! : UNDEFINED;
}

/** Builds an object from entries, in JavaScript's key order. */
export function obj(entries: [string, Value][], server = false): Obj {
  const o: Obj = { t: 'object', keys: [], props: {} };
  for (const [k, v] of entries) setProp(o, k, v);
  if (server) o.server = true;
  return o;
}

export function arr(items: Value[], server = false): Arr {
  return server ? { t: 'array', items, server: true } : { t: 'array', items };
}

/** Marks a document and everything in it as coming from the server, as mongosh's driver does. */
export function fromServer(v: Value): Value {
  if (isObj(v)) {
    v.server = true;
    for (const k of v.keys) fromServer(v.props[k]!);
  } else if (isArr(v)) {
    v.server = true;
    for (const item of v.items) fromServer(item);
  }
  return v;
}

export function fromPlain(x: unknown, server = false): Value {
  if (x === undefined) return UNDEFINED;
  if (x === null || typeof x === 'boolean' || typeof x === 'string') return x;
  if (typeof x === 'number') return num(x);
  if (Array.isArray(x))
    return arr(
      x.map((i) => fromPlain(i, server)),
      server,
    );
  return obj(
    Object.entries(x as Record<string, unknown>).map(([k, i]) => [k, fromPlain(i, server)]),
    server,
  );
}
