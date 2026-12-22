import type { Api, Arr, Bson, Obj, Value } from './value';

/**
 * How mongosh 2.14.3 prints values: Node.js 24's util.inspect with mongosh's options (depth 6,
 * compact 3, the default 80-column break length), and mongosh's own forms for BSON types. The
 * layout rules follow Node's lib/internal/util/inspect.js; fixtures/reference/mongosh-2.14.3
 * has mongosh's own output for a set of values, which the tests compare against.
 *
 * In an interactive session, documents that come back from the server are printed with
 * "deep inspect": each one is inspected on its own, as if it started at the left margin, with no
 * depth limit, and then indented into place. That is why `db.hello()` keeps
 * `topologyVersion: { processId: ..., counter: ... }` on one 91-column line.
 */
export interface InspectEnv {
  /** Print server documents the interactive way. */
  deep: boolean;
  /** What `db.getMongo()` prints, for printing mongosh's own objects. */
  uri: string;
  /** printjson(): every object on lines of its own, no depth limit. */
  printjson?: boolean;
}

interface Ctx {
  env: InspectEnv;
  /** Node's `compact`: 3, or false for printjson(). */
  compact: number | false;
  indentationLvl: number;
  currentDepth: number;
  depth: number;
  maxArrayLength: number;
  maxStringLength: number;
}

const BREAK_LENGTH = 80;
const COMPACT = 3;
/** Strings no longer than this are never split at their line breaks. */
const MIN_LINE_WIDTH = 16;

function newCtx(env: InspectEnv, deep: boolean): Ctx {
  if (env.printjson) deep = true;
  return {
    env,
    compact: env.printjson ? false : COMPACT,
    indentationLvl: 0,
    currentDepth: 0,
    depth: deep ? Infinity : 6,
    maxArrayLength: deep ? Infinity : 100,
    maxStringLength: deep ? Infinity : 10000,
  };
}

/** util.inspect(value) as mongosh calls it. */
export function inspect(v: Value, env: InspectEnv): string {
  return formatValue(newCtx(env, false), v, 0);
}

const META: string[] = [];
for (let i = 0; i < 0xa0; i++) {
  if (i < 0x20 || (i >= 0x7f && i < 0xa0))
    META[i] = `\\x${i.toString(16).toUpperCase().padStart(2, '0')}`;
}
Object.assign(META, { 8: '\\b', 9: '\\t', 10: '\\n', 12: '\\f', 13: '\\r', 39: "\\'", 92: '\\\\' });

/** Quotes a string as Node does: single quotes, else double, else backticks, escaping the rest. */
export function strEscape(str: string): string {
  let quote = "'";
  if (str.includes("'")) {
    if (!str.includes('"')) quote = '"';
    else if (!str.includes('`') && !str.includes('${')) quote = '`';
  }
  let out = '';
  for (const ch of str) {
    const c = ch.charCodeAt(0);
    if ((ch === "'" && quote === "'") || c === 92 || c < 32 || (c > 126 && c < 160)) out += META[c];
    else out += ch;
  }
  return quote + out + quote;
}

const KEY = /^[a-zA-Z_][a-zA-Z_0-9]*$/;

function formatNumber(n: number): string {
  return Object.is(n, -0) ? '-0' : String(n);
}

function formatString(ctx: Ctx, value: string): string {
  let trailer = '';
  if (value.length > ctx.maxStringLength) {
    const remaining = value.length - ctx.maxStringLength;
    value = value.slice(0, ctx.maxStringLength);
    trailer = `... ${remaining} more character${remaining > 1 ? 's' : ''}`;
  }
  if (value.length > MIN_LINE_WIDTH && value.length > BREAK_LENGTH - ctx.indentationLvl - 4) {
    return (
      value
        .split(/(?<=\n)/)
        .map(strEscape)
        .join(` +\n${' '.repeat(ctx.indentationLvl + 2)}`) + trailer
    );
  }
  return strEscape(value) + trailer;
}

const isoDate = (ms: number): string => new Date(ms).toISOString();

/**
 * mongosh's printable forms of the BSON types (shell-bson's printable-bson.ts; Date's comes from
 * cli-repl's format-output.ts).
 */
function formatBson(v: Bson): string {
  switch (v.t) {
    case 'ObjectId':
      return `ObjectId('${v.hex}')`;
    case 'Long':
      return `Long('${v.v}')`;
    case 'Int32':
      return `Int32(${formatNumber(v.v)})`;
    case 'Double':
      return `Double(${formatNumber(v.v)})`;
    case 'Decimal128':
      return `Decimal128('${v.v}')`;
    case 'Timestamp':
      return `Timestamp({ t: ${v.time}, i: ${v.inc} })`;
    case 'Date':
      return v.ms === null || Number.isNaN(v.ms) ? 'Invalid Date' : `ISODate('${isoDate(v.ms)}')`;
    case 'MinKey':
      return 'MinKey()';
    case 'MaxKey':
      return 'MaxKey()';
    case 'UUID': {
      const h = v.hex;
      return `UUID('${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}')`;
    }
    case 'Binary':
      return `Binary.createFromBase64('${v.base64}', ${v.sub})`;
  }
}

/** How mongosh's own objects print: a database by name, the connection by its URI. */
export function formatApi(v: Api, uri: string): string {
  switch (v.kind) {
    case 'db':
      return v.db!;
    case 'mongo':
      return uri;
    case 'rs':
      return `ReplicaSet class connected to ${uri} via db ${v.db}`;
    case 'collection':
      return `${v.db}.${v.name}`;
  }
}

function formatValue(ctx: Ctx, v: Value, recurseTimes: number): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number') return formatNumber(v);
  if (typeof v === 'string') return formatString(ctx, v);
  switch (v.t) {
    case 'undefined':
      return 'undefined';
    case 'number':
      return v.v;
    case 'api':
      return formatApi(v, ctx.env.uri);
    case 'function':
      return `[Function: ${v.name}]`;
    case 'object':
    case 'array':
      if (v.server && ctx.env.deep) {
        // mongosh's custom inspect: a fresh inspect call of its own, then indented into place.
        const own = formatRaw(newCtx(ctx.env, true), v, 0);
        return own.replaceAll('\n', `\n${' '.repeat(ctx.indentationLvl)}`);
      }
      return formatRaw(ctx, v, recurseTimes);
    default:
      return formatBson(v);
  }
}

function formatRaw(ctx: Ctx, v: Obj | Arr, recurseTimes: number): string {
  const isArray = v.t === 'array';
  if (isArray ? v.items.length === 0 : v.keys.length === 0) return isArray ? '[]' : '{}';
  if (recurseTimes > ctx.depth) return isArray ? '[Array]' : '[Object]';
  recurseTimes += 1;
  ctx.currentDepth = recurseTimes;
  const output: string[] = [];
  if (isArray) {
    const len = Math.min(ctx.maxArrayLength, v.items.length);
    for (let i = 0; i < len; i++) output.push(formatProperty(ctx, v.items[i]!, recurseTimes));
    const remaining = v.items.length - len;
    if (remaining > 0) output.push(`... ${remaining} more item${remaining > 1 ? 's' : ''}`);
  } else {
    for (const k of v.keys) {
      const name = KEY.test(k) ? k : strEscape(k);
      output.push(`${name}: ${formatProperty(ctx, v.props[k]!, recurseTimes)}`);
    }
  }
  return reduceToSingleString(ctx, output, isArray ? ['[', ']'] : ['{', '}'], v, recurseTimes);
}

function formatProperty(ctx: Ctx, value: Value, recurseTimes: number): string {
  if (typeof value === 'object' && value !== null && value.t === 'undefined') return 'undefined';
  ctx.indentationLvl += 2;
  const str = formatValue(ctx, value, recurseTimes);
  ctx.indentationLvl -= 2;
  return str;
}

function reduceToSingleString(
  ctx: Ctx,
  output: string[],
  braces: [string, string],
  v: Obj | Arr,
  recurseTimes: number,
): string {
  const entries = output.length;
  if (ctx.compact !== false) {
    if (v.t === 'array' && entries > 6) output = groupArrayElements(ctx, output, v);
  }
  // `currentDepth` is the depth of the object entered last, which can be shallower than one
  // entered before it, as in Node. An object goes on one line only when that last one is fewer
  // than `compact` levels below it and the line fits.
  if (
    ctx.compact !== false &&
    ctx.currentDepth - recurseTimes < ctx.compact &&
    entries === output.length
  ) {
    const start = output.length + ctx.indentationLvl + braces[0].length + 10;
    if (isBelowBreakLength(output, start)) {
      const joined = output.join(', ');
      if (!joined.includes('\n')) return `${braces[0]} ${joined} ${braces[1]}`;
    }
  }
  const indentation = `\n${' '.repeat(ctx.indentationLvl)}`;
  return `${braces[0]}${indentation}  ${output.join(`,${indentation}  `)}${indentation}${braces[1]}`;
}

function isBelowBreakLength(output: string[], start: number): boolean {
  let total = output.length + start;
  if (total + output.length > BREAK_LENGTH) return false;
  for (const o of output) {
    total += o.length;
    if (total > BREAK_LENGTH) return false;
  }
  return true;
}

function groupArrayElements(ctx: Ctx, output: string[], value: Arr): string[] {
  let totalLength = 0;
  let maxLength = 0;
  let outputLength = output.length;
  if (ctx.maxArrayLength < output.length) outputLength--;
  const separatorSpace = 2;
  const dataLen: number[] = [];
  for (let i = 0; i < outputLength; i++) {
    const len = output[i]!.length;
    dataLen.push(len);
    totalLength += len + separatorSpace;
    if (maxLength < len) maxLength = len;
  }
  const actualMax = maxLength + separatorSpace;
  if (
    actualMax * 3 + ctx.indentationLvl < BREAK_LENGTH &&
    (totalLength / actualMax > 5 || maxLength <= 6)
  ) {
    const averageBias = Math.sqrt(actualMax - totalLength / output.length);
    const biasedMax = Math.max(actualMax - 3 - averageBias, 1);
    const columns = Math.min(
      Math.round(Math.sqrt(2.5 * biasedMax * outputLength) / biasedMax),
      Math.floor((BREAK_LENGTH - ctx.indentationLvl) / actualMax),
      COMPACT * 4,
      15,
    );
    if (columns <= 1) return output;
    const tmp: string[] = [];
    const maxLineLength: number[] = [];
    for (let i = 0; i < columns; i++) {
      let lineLength = 0;
      for (let j = i; j < output.length; j += columns) {
        if (dataLen[j]! > lineLength) lineLength = dataLen[j]!;
      }
      maxLineLength.push(lineLength + separatorSpace);
    }
    let padStart = true;
    for (let i = 0; i < output.length; i++) {
      const item = value.items[i];
      const isNumber =
        typeof item === 'number' ||
        (typeof item === 'object' && item !== null && item.t === 'number');
      if (!isNumber) {
        padStart = false;
        break;
      }
    }
    for (let i = 0; i < outputLength; i += columns) {
      const max = Math.min(i + columns, outputLength);
      let str = '';
      let j = i;
      for (; j < max - 1; j++) {
        const cell = `${output[j]}, `;
        const width = maxLineLength[j - i]!;
        str += padStart ? cell.padStart(width) : cell.padEnd(width);
      }
      str += padStart ? output[j]!.padStart(maxLineLength[j - i]! - separatorSpace) : output[j]!;
      tmp.push(str);
    }
    if (ctx.maxArrayLength < output.length) tmp.push(output[outputLength]!);
    return tmp;
  }
  return output;
}
