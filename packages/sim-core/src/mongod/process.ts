import { enterDir, fileNow, isDir, parentOf, readFile } from '../fs';
import { KERNEL } from '../image';
import { nextRandom } from '../rng';
import type { Playground, Server } from '../playground';
import { allowed, W, X } from '../users';
import type { Options } from './config';
import { readConfig } from './config';
import { BOOL_OPTIONS, INT_OPTIONS } from './options';
import recorded from './recorded-log.json';

/**
 * mongod 9.0.9 starting and stopping under systemd. The log lines come from logs recorded on a
 * real run (recorded-log.json); the checks before them follow what that run showed: config
 * errors on stderr with exit 2, a log file it can't open with exit 1, a missing or read-only
 * dbPath with exit 100, an address it can't bind with exit 48.
 */

export interface MongodRun {
  pid: number;
  /** When it started, in milliseconds since 1970. */
  started: number;
  /** The settings it read at start. Editing the file changes nothing until a restart. */
  options: Record<string, string>;
  dbPath: string;
  port: number;
  /** The addresses it listens on, as `ip:port`. */
  listen: string[];
  /** Its startup warnings as mongosh shows them: the log line's date, then its message. */
  warnings: string[];
  /** Connections accepted so far; the next one gets this number plus one. */
  connections: number;
}

export interface StartOutcome {
  /** What mongod writes to stdout and stderr, which the journal keeps: offset in ms, text. */
  lines: [number, string][];
  /** How it ended, if it didn't keep running: exit status, ms after start. */
  exit: { status: number; after: number } | null;
}

/** The lab's VMs: 4 GiB of RAM, so MemTotal is a little under that. Illustrative. */
const MEM_TOTAL_MB = 3735;

const CONFIG = '/etc/mongod.conf';
const iso = (ms: number) => new Date(ms).toISOString().replace('Z', '+00:00');

function shuffling(t: number, seed: number): string {
  return `{"t":{"$date":"${iso(t)}"},"s":"I",  "c":"-",        "id":8991200, "ctx":"main","msg":"Shuffling initializers","attr":{"seed":${seed}}}`;
}

function noFork(t: number): string {
  return `{"t":{"$date":"${iso(t)}"},"s":"I",  "c":"CONTROL",  "id":7484500, "ctx":"main","msg":"Environment variable MONGODB_CONFIG_OVERRIDE_NOFORK == 1, overriding \\"processManagement.fork\\" to false"}`;
}

function fatal(t: number, code: number, codeName: string, errmsg: string): string {
  return `{"t":{"$date":"${iso(t)}"},"s":"F",  "c":"CONTROL",  "id":20574,   "ctx":"main","msg":"Error during global initialization","attr":{"error":{"code":${code},"codeName":"${codeName}","errmsg":"${errmsg}"}}}`;
}

const terminating = (conn: number) =>
  `{"t":{"$date":"{{date}}"},"s":"I",  "c":"COMMAND",  "id":4695400, "ctx":"conn${conn}","msg":"Terminating via shutdown command","attr":{"force":false,"timeoutMillis":15000}}`;

const random32 = (pg: Playground) => Math.floor(nextRandom(pg) * 2 ** 32);

function uuid(pg: Playground): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(nextRandom(pg) * 16).toString(16));
  hex[12] = '4';
  hex[16] = ((parseInt(hex[16]!, 16) & 3) | 8).toString(16);
  const h = hex.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** "Options set by command line": the settings as a document, keys sorted, values typed. */
export function optionsJson(options: Options): string {
  const doc: Record<string, unknown> = { config: CONFIG };
  for (const [path, value] of options) {
    const keys = path.split('.');
    let node = doc;
    for (const k of keys.slice(0, -1)) node = (node[k] ??= {}) as Record<string, unknown>;
    node[keys[keys.length - 1]!] = INT_OPTIONS.has(path)
      ? Number(value)
      : BOOL_OPTIONS.has(path)
        ? value === 'true'
        : value;
  }
  const sorted = (v: unknown): unknown =>
    v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, sorted((v as Record<string, unknown>)[k])]),
        )
      : v;
  return JSON.stringify(sorted(doc));
}

/** A name's IPv4 address on the server: /etc/hosts, then nss-myhostname, else null. */
export function resolve(server: Server, name: string): string | null {
  if (/^[\d.]+$/.test(name) || name.includes(':')) return name;
  const wanted = name.toLowerCase();
  for (const line of (server.fs.files['/etc/hosts']?.content ?? '').split('\n')) {
    const [ip, ...names] = line.replace(/#.*/, '').trim().split(/\s+/);
    if (ip && names.some((n) => n.toLowerCase() === wanted)) return ip.includes(':') ? null : ip;
  }
  // nss-myhostname answers for localhost, and for the machine's own name with its addresses.
  if (wanted === 'localhost' || wanted === 'localhost.localdomain') return '127.0.0.1';
  const own = server.hostname.toLowerCase();
  if (wanted === own || wanted === own.split('.')[0]) return server.ip;
  return null;
}

const isLocal = (server: Server, ip: string) =>
  ip.startsWith('127.') || ip === '0.0.0.0' || ip === server.ip || ip === '::1' || ip === '::';

/**
 * Fills a recorded line's `{{...}}` from `vars`: `{{date}}` from `t`, the WiredTiger times from
 * `t0` plus the microseconds the placeholder gives.
 */
function fill(line: string, t: number, t0: number, vars: Record<string, string>): string {
  return line.replace(/\{\{(\w+)(?::(-?\d+))?\}\}/g, (_, name: string, us?: string) => {
    if (name === 'date') return iso(t);
    if (name === 'tsSec' || name === 'tsUsec') {
      const abs = t0 * 1000 + Number(us);
      return String(name === 'tsSec' ? Math.floor(abs / 1e6) : abs % 1e6);
    }
    return vars[name] ?? '';
  });
}

type Recording = [number, string][];

/** Data files a first start creates, with the sizes the recorded run had. */
const DATA_FILES: [string, number][] = [
  ['WiredTiger', 50],
  ['WiredTiger.lock', 21],
  ['WiredTiger.turtle', 1601],
  ['WiredTiger.wt', 49152],
  ['WiredTigerHS.wt', 4096],
  ['_mdb_catalog.wt', 20480],
  ['sizeStorer.wt', 36864],
  ['storage.bson', 114],
];
const IDENT_SIZES = [4096, 20480, 36864, 4096, 36864, 4096, 20480];

/** The THP startup warnings mongod 9.0 gives for the current sysfs settings. */
function thpWarnings(server: Server, t: number): string[] {
  const read = (p: string) => server.fs.files[p]?.content.trim() ?? '';
  const pick = (s: string) => /\[(.+?)\]/.exec(s)?.[1] ?? s;
  const out: string[] = [];
  const w = recorded.warnings;
  const defrag = pick(read('/sys/kernel/mm/transparent_hugepage/defrag'));
  const enabled = pick(read('/sys/kernel/mm/transparent_hugepage/enabled'));
  const ptes = read('/sys/kernel/mm/transparent_hugepage/khugepaged/max_ptes_none');
  if (enabled && enabled !== 'always') {
    out.push(
      w.thpDefrag
        .replace('transparent_hugepage/defrag', 'transparent_hugepage/enabled')
        .replace('"desiredValue":"defer+madvise"', '"desiredValue":"always"')
        .replace('{{value}}', enabled),
    );
  }
  if (defrag && defrag !== 'defer+madvise') out.push(w.thpDefrag.replace('{{value}}', defrag));
  if (ptes && ptes !== '0') out.push(w.thpMaxPtesNone.replace('{{value}}', ptes));
  return out.map((l) => l.replace('{{date}}', iso(t)));
}

/**
 * Starts mongod as the unit does (`mongod -f /etc/mongod.conf` as user mongod) at time `t`,
 * writing its log and data files. On success `server.mongod` holds what it runs with.
 */
export function startMongod(pg: Playground, server: Server, t: number, pid: number): StartOutcome {
  const lines: [number, string][] = [[3, shuffling(t + 3, random32(pg))]];
  const exit = (status: number, after: number): StartOutcome => ({
    lines,
    exit: { status, after },
  });

  const conf = readFile(server, CONFIG, 'mongod');
  if ('error' in conf) {
    lines.push([5, `Error opening config file: ${conf.error}`]);
    lines.push([5, "try '/usr/bin/mongod --help' for more information"]);
    return exit(2, 8);
  }
  const parsed = readConfig(conf.content);
  if (!parsed.ok) {
    for (const l of parsed.stderr) lines.push([6, l]);
    return exit(parsed.exit, 9);
  }
  const opts = parsed.options;
  const port = Number(opts.get('net.port') ?? '27017');
  const authorization = opts.get('security.authorization');
  if (authorization !== undefined && !/^(enabled|disabled)$/.test(authorization)) {
    const msg = "security.authorization expects either 'enabled' or 'disabled'";
    lines.push([6, fatal(t + 6, 2, 'BadValue', msg)]);
    return exit(1, 9);
  }
  lines.push([6, noFork(t + 6)]);
  if (
    authorization === 'enabled' &&
    opts.has('replication.replSetName') &&
    !opts.has('security.keyFile')
  ) {
    lines.push([
      7,
      'BadValue: security.keyFile is required when authorization is enabled with replica sets',
    ]);
    lines.push([7, "try '/usr/bin/mongod --help' for more information"]);
    return exit(2, 9);
  }
  if (port > 65535 || port < 0) {
    const bound = port > 65535 ? 'less than or equal to 65535' : 'greater than or equal to 0';
    lines.push([7, fatal(t + 7, 2, 'BadValue', `net.port must be ${bound}`)]);
    return exit(1, 9);
  }

  // The log file: mongod opens it next, and exits if it can't.
  const logPath = opts.get('systemLog.destination') === 'file' ? opts.get('systemLog.path') : '';
  const logFile = logPath ? server.fs.files[logPath] : undefined;
  const canLog =
    !logPath ||
    (logFile
      ? allowed(server, logFile, 'mongod', W)
      : isDir(server, parentOf(logPath)) &&
        allowed(server, server.fs.dirs[parentOf(logPath)]!, 'mongod', W | X));
  if (!canLog) {
    const msg = `Can't initialize rotatable log file :: caused by :: Failed to open ${logPath}`;
    lines.push([7, fatal(t + 7, 38, 'FileNotOpen', msg)]);
    return exit(1, 9);
  }

  const dbPath = opts.get('storage.dbPath') ?? '/data/db';
  const vars: Record<string, string> = {
    pid: String(pid),
    host: server.hostname,
    port: String(port),
    dbPath,
    kernel: KERNEL,
    options: optionsJson(opts),
    cacheMB: String(Math.floor((MEM_TOTAL_MB - 1024) / 2)),
    spillMB: String(Math.floor((402 * MEM_TOTAL_MB) / 16087)),
    spillTargetMB: '20',
    spillTriggerMB: String(Math.floor((321 * MEM_TOTAL_MB) / 16087)),
    seed: String(random32(pg)),
  };
  const data = (server.mongodData[dbPath] ??= Array.from({ length: recorded.uuidCount }, () =>
    uuid(pg),
  ));
  data.forEach((u, k) => (vars[`uuid${k}`] = u));

  const extra: string[] = [];
  const listen: string[] = [];
  let bindError: string | null = null;
  const bindIp =
    opts.get('net.bindIpAll') === 'true' ? '0.0.0.0' : (opts.get('net.bindIp') ?? '127.0.0.1');
  for (const entry of bindIp
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    const ip = resolve(server, entry);
    if (!ip) {
      extra.push(
        recorded.warnings.unresolved.replace('{{host}}', entry).replace('{{port}}', String(port)),
      );
      continue;
    }
    const address = ip.includes(':') ? `[${ip}]:${port}` : `${ip}:${port}`;
    if (!isLocal(server, ip)) bindError ??= address;
    if (!listen.includes(address)) listen.push(address);
  }

  const dbDir = server.fs.dirs[dbPath];
  const fresh = !server.fs.files[`${dbPath}/WiredTiger`];
  let rec: Recording;
  let status: number | null = null;
  if (!dbDir) {
    rec = recorded.noDbPath as Recording;
    status = 100;
  } else if (
    fresh &&
    (enterDir(server, dbPath, 'mongod') || !allowed(server, dbDir, 'mongod', W))
  ) {
    rec = recorded.dbPathDenied as Recording;
    status = 100;
  } else if (bindError) {
    rec = recorded.bindFailed as Recording;
    vars.address = bindError;
    status = 48;
  } else if (port < 1024) {
    rec = recorded.portDenied as Recording;
    vars.address = listen[0] ?? `127.0.0.1:${port}`;
    status = 48;
  } else rec = (fresh ? recorded.fresh : recorded.restart) as Recording;

  // The recorded runs started 10 ms in; the log's first line comes about that long after start.
  const t0 = t + 10;
  const out: string[] = [];
  let listed = false;
  for (const [off, raw] of rec) {
    const when = t0 + off;
    let line = raw;
    if (line.startsWith('{{startupWarnings}}')) {
      line = line.slice('{{startupWarnings}}'.length);
      // Its first warning is that access control is off.
      if (authorization !== 'enabled') out.push(fill(line, when, t0, vars));
      out.push(...thpWarnings(server, when));
      continue;
    }
    if (line.includes('"id":21951,')) {
      out.push(fill(line, when, t0, vars), ...extra.map((e) => e.replace('{{date}}', iso(when))));
      continue;
    }
    if (line.includes('"id":23015,') && status === null) {
      // The recording listened on one address and the socket; this run lists its own.
      if (listed) continue;
      listed = true;
      for (const a of [...listen, `/tmp/mongodb-${port}.sock`]) {
        out.push(fill(line, when, t0, { ...vars, address: a }));
      }
      continue;
    }
    out.push(fill(line, when, t0, vars));
  }
  writeLog(server, logPath, opts.get('systemLog.logAppend') === 'true', out, lines);

  if (status !== null) return exit(status, 10 + rec[rec.length - 1]![0] + 2);

  if (fresh) {
    createDataFiles(server, dbPath, recorded.fresh as Recording, vars);
    delete server.mongodStore?.[dbPath];
  }
  const lock = server.fs.files[`${dbPath}/mongod.lock`];
  if (lock) lock.content = `${pid}\n`;
  server.mongod = {
    pid,
    started: t,
    options: Object.fromEntries(opts),
    dbPath,
    port,
    listen,
    warnings: out.flatMap((l) => {
      const m =
        /^\{"t":\{"\$date":"([^"]+)"\}.*"msg":"((?:[^"\\]|\\.)*)".*"tags":\["startupWarnings"\]/.exec(
          l,
        );
      return m ? [`${m[1]}: ${JSON.parse(`"${m[2]}"`) as string}`] : [];
    }),
    connections: 0,
  };
  return { lines, exit: null };
}

/** Where the log goes: the file, or stdout (the journal) when systemLog names none. */
function writeLog(
  server: Server,
  path: string | undefined,
  append: boolean,
  out: string[],
  stdout: [number, string][],
): void {
  if (!path) {
    for (const l of out) if (l) stdout.push([10, l]);
    return;
  }
  const text = out.join('\n') + '\n';
  const f = server.fs.files[path];
  if (f) {
    f.content = append ? f.content + text : text;
    delete f.size;
    f.mtime = fileNow();
  } else {
    server.fs.files[path] = {
      content: text,
      owner: 'mongod',
      group: 'mongod',
      mode: 0o600,
      mtime: fileNow(),
    };
  }
}

function createDataFiles(
  server: Server,
  dbPath: string,
  rec: Recording,
  vars: Record<string, string>,
): void {
  const own = { owner: 'mongod', group: 'mongod', mtime: fileNow() };
  for (const d of ['_tmp', 'diagnostic.data', 'journal']) {
    server.fs.dirs[`${dbPath}/${d}`] = { ...own, mode: 0o700 };
  }
  for (const [name, size] of DATA_FILES) {
    server.fs.files[`${dbPath}/${name}`] = { ...own, content: '', mode: 0o600, size };
  }
  server.fs.files[`${dbPath}/mongod.lock`] = { ...own, content: '', mode: 0o600 };
  const idents = rec.flatMap(([, l]) =>
    [...l.matchAll(/table:((?:collection|index)-\{\{uuid\d+\}\})/g)].map((m) => m[1]!),
  );
  idents.forEach((id, k) => {
    const name = id.replace(/\{\{(\w+)\}\}/, (_, v: string) => vars[v] ?? '');
    server.fs.files[`${dbPath}/${name}.wt`] = {
      ...own,
      content: '',
      mode: 0o600,
      size: IDENT_SIZES[k % IDENT_SIZES.length]!,
    };
  });
}

/** The log ID of what a shutdown does first when nobody sent a signal. */
const QUIESCE_ID = '"id":4794602,';

/**
 * mongod's shutdown as recorded, the lock file emptied: on SIGTERM from `systemctl stop`, or asked
 * for in mongosh over connection `conn`. Returns how long it took in ms, and what went to stdout
 * (only when the log has no file).
 */
export function stopMongod(
  server: Server,
  t: number,
  conn?: number,
): { after: number; lines: [number, string][] } {
  const run = server.mongod;
  if (!run) return { after: 0, lines: [] };
  let rec = recorded.shutdown as Recording;
  if (conn !== undefined) {
    // No signal arrives, and the rest is logged by a thread of its own.
    const rest = rec.slice(rec.findIndex(([, l]) => l.includes(QUIESCE_ID)));
    rec = [
      [0, terminating(conn)],
      ...rest.map(([off, l]): [number, string] => [
        off,
        l.replace('"ctx":"SignalHandler"', '"ctx":"thread47"'),
      ]),
    ];
  }
  const vars: Record<string, string> = {
    pid: String(run.pid),
    host: server.hostname,
    port: String(run.port),
    dbPath: run.dbPath,
  };
  const t0 = t + 2;
  const out = rec.map(([off, l]) => fill(l, t0 + off, t0, vars));
  const logPath =
    run.options['systemLog.destination'] === 'file' ? run.options['systemLog.path'] : undefined;
  const lines: [number, string][] = [];
  writeLog(server, logPath, true, out, lines);
  const lock = server.fs.files[`${run.dbPath}/mongod.lock`];
  if (lock) lock.content = '';
  server.mongod = null;
  return { after: 2 + rec[rec.length - 1]![0] + 3, lines };
}
