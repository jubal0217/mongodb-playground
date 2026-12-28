import { KERNEL, OS_RELEASE } from '../image';
import type { Mount } from '../machine';
import {
  bootTime,
  CPUS,
  DISK,
  hexId,
  KERNEL_BUILD,
  loadAverage,
  memory,
  mounts,
  uptimeSeconds,
} from '../machine';
import type { Playground, Server } from '../playground';
import { resolvePath, stat } from '../fs';
import type { Call, Cmd } from '../shell/run';
import { now } from '../time';
import { human, opts, unsupported } from './fileops';
import { getopt, quote } from './getopt';

const server = (c: Call) => c.s.host as Server;
const two = (n: number) => String(n).padStart(2, '0');
/** The learner's own login is on this server, with a terminal (not `ssh host cmd`). */
export const loggedIn = (c: Call): boolean =>
  !c.s.inline && c.s.playground.servers[c.s.playground.at ?? -1] === c.s.host;

/** The /etc/hosts lines for a name (in any case) or an address, in file order. */
export function hostsLookup(sv: Server, name: string): { ip: string; names: string[] }[] {
  const text = sv.fs.files['/etc/hosts']?.content ?? '';
  const out: { ip: string; names: string[] }[] = [];
  for (const raw of text.split('\n')) {
    const fields = raw.replace(/#.*/, '').trim().split(/\s+/);
    if (fields.length < 2) continue;
    const [ip, ...names] = fields;
    if (ip === name || names.some((n) => n.toLowerCase() === name.toLowerCase())) {
      out.push({ ip: ip!, names });
    }
  }
  return out;
}

export const hostname: Cmd = (c) => {
  const o = opts(c, 'hostname', 'fsidIyAa', {
    fqdn: ['f', 0],
    long: ['f', 0],
    short: ['s', 0],
    'ip-address': ['i', 0],
    domain: ['d', 0],
    'all-ip-addresses': ['I', 0],
    nis: ['y', 0],
  });
  if (typeof o === 'number') return o;
  const sv = server(c);
  const name = sv.hostname;
  if (o.args.length) {
    if (c.user !== 'root') {
      c.err('hostname: you must be root to change the host name\n');
      return 1;
    }
    sv.hostname = o.args[0]!;
    return 0;
  }
  if (o.has('y')) {
    c.err('hostname: Local domain name not set\n');
    return 1;
  }
  if (o.has('I')) {
    c.out(`${sv.ip} \n`);
    return 0;
  }
  if (o.has('i')) {
    const found = hostsLookup(sv, name).map((h) => h.ip);
    c.out(`${(found.length ? found : [sv.ip]).join(' ')}\n`);
    return 0;
  }
  const short = name.split('.')[0]!;
  if (o.has('s')) c.out(`${short}\n`);
  else if (o.has('d')) c.out(`${name.includes('.') ? name.slice(name.indexOf('.') + 1) : ''}\n`);
  else if (o.has('f')) c.out(`${hostsLookup(sv, name)[0]?.names[0] ?? name}\n`);
  else c.out(`${name}\n`);
  return 0;
};

/** The image's own hostname, before cloud-init or the learner set one: none is set statically. */
const UNSET = 'localhost.localdomain';

export const hostnamectl: Cmd = (c) => {
  const p = getopt(
    'hostnamectl',
    c.argv.slice(1),
    'hH:M:j',
    {
      help: ['h', 0],
      version: ['version', 0],
      transient: ['transient', 0],
      static: ['static', 0],
      pretty: ['pretty', 0],
      host: ['H', 1],
      machine: ['M', 1],
      json: ['json', 1],
      'no-ask-password': ['', 0],
    },
    false,
  );
  if ('error' in p) {
    c.err(p.error);
    return 1;
  }
  const which = p.opts.map(([k]) => k).filter(Boolean);
  const other = which.find((k) => k !== 'static' && k !== 'pretty');
  if (other) {
    c.info(`(hostnamectl ${other.length > 1 ? '--' : '-'}${other} isn't simulated yet)`);
    return 1;
  }
  const [verb = 'status', name, ...more] = p.operands;
  const sv = server(c);
  const naming = verb === 'hostname' || verb === 'set-hostname';
  if (more.length && naming) {
    c.err('Too many arguments.\n');
    return 1;
  }
  if (verb === 'status') {
    const last = which[which.length - 1];
    if (last === 'pretty') c.out(`${sv.prettyHostname ?? ''}\n`);
    else if (last) c.out(sv.hostname === UNSET ? '\n' : `${sv.hostname}\n`);
    else c.out(hostnamectlStatus(c.s.playground, sv));
    return 0;
  }
  if (verb === 'hostname' && name === undefined) {
    c.out(`${sv.hostname}\n`);
    return 0;
  }
  if (naming) {
    if (name === undefined) {
      c.err('Too few arguments.\n');
      return 1;
    }
    return setHostname(c, sv, name, which);
  }
  if (['icon-name', 'chassis', 'deployment', 'location'].includes(verb)) {
    c.info(`(hostnamectl ${verb} isn't simulated yet)`);
    return 1;
  }
  c.err(`Unknown command verb ${verb}.\n`);
  return 1;
};

function setHostname(c: Call, sv: Server, name: string, which: string[]): number {
  if (c.user !== 'root') {
    // Over SSH with no password for cloud-user, polkit has no one to ask.
    c.err('Could not set static hostname: Interactive authentication required.\n');
    c.note(`Changing the hostname needs root: sudo hostnamectl set-hostname ${name}`, 'info');
    return 1;
  }
  if (which.includes('pretty') && !which.includes('static')) {
    // Only the pretty name, which can be any text. An empty one unsets it.
    if (name) sv.prettyHostname = name;
    else delete sv.prettyHostname;
    return 0;
  }
  // A name that isn't valid becomes the pretty hostname, and systemd's hostname_cleanup() makes
  // the static one from it, as recorded: "bad name" gives badname, and mongodb_1 gives mongodb1.
  const clean = name
    .replace(/[^A-Za-z0-9.-]/g, '')
    .replace(/-\.+/g, '-')
    .replace(/\.[.-]+/g, '.')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 64);
  if (clean !== name && which.includes('static')) {
    c.err(`Could not set static hostname: Invalid static hostname '${name}'\n`);
    return 1;
  }
  if (!clean) {
    c.info("(the lab doesn't unset the hostname)");
    return 1;
  }
  delete sv.prettyHostname;
  if (clean !== name.replace(/\.$/, '')) {
    sv.prettyHostname = name;
    c.note(
      `${name} isn't a valid hostname. systemd took out what a hostname can't have, so the server is now called ${clean}.`,
      'info',
    );
  }
  name = clean;
  sv.hostname = name;
  const short = name.split('.')[0]!;
  const prompt = sv.shell.hostname?.split('.')[0];
  if (prompt !== undefined && prompt !== short) {
    c.note(
      `The prompt says ${prompt} until a new shell starts, because bash reads the server's name once. To see ${short} there, type bash, or exit and ssh in again.`,
      'info',
    );
  }
  const f = sv.fs.files['/etc/hostname'];
  const t = now(c.s.playground);
  if (f) {
    f.content = name + '\n';
    f.mtime = t;
  } else {
    sv.fs.files['/etc/hostname'] = {
      content: name + '\n',
      owner: 'root',
      group: 'root',
      mode: 0o644,
      mtime: t,
    };
  }
  return 0;
}

/** systemd 252's hostnamectl status on a KVM guest. The hardware lines are illustrative. */
function hostnamectlStatus(pg: Playground, sv: Server): string {
  const pretty = /PRETTY_NAME="([^"]*)"/.exec(OS_RELEASE)![1]!;
  const cpe = /CPE_NAME="([^"]*)"/.exec(OS_RELEASE)![1]!;
  const rows: [string, string][] = [
    ['Static hostname', sv.hostname === UNSET ? '(unset)' : sv.hostname],
  ];
  if (sv.hostname === UNSET) rows.push(['Transient hostname', 'localhost']);
  if (sv.prettyHostname) rows.push(['Pretty hostname', sv.prettyHostname]);
  rows.push(
    ['Icon name', 'computer-vm'],
    ['Chassis', 'vm 🖴'],
    ['Machine ID', hexId(`${sv.name}:machine`)],
    ['Boot ID', hexId(`${sv.name}:boot:${sv.booted ?? pg.start}`)],
    ['Virtualization', 'kvm'],
    ['Operating System', pretty],
    ['CPE OS Name', cpe],
    ['Kernel', `Linux ${KERNEL}`],
    ['Architecture', 'x86-64'],
    ['Hardware Vendor', 'Red Hat'],
    ['Hardware Model', 'KVM'],
    ['Firmware Version', '1.16.3-4.el9'],
  );
  const w = Math.max(...rows.map(([k]) => k.length));
  return rows.map(([k, v]) => `${k.padStart(w)}: ${v}\n`).join('');
}

export const uname: Cmd = (c) => {
  const o = opts(c, 'uname', 'asnrvmpio', {
    all: ['a', 0],
    'kernel-name': ['s', 0],
    nodename: ['n', 0],
    'kernel-release': ['r', 0],
    'kernel-version': ['v', 0],
    machine: ['m', 0],
    processor: ['p', 0],
    'hardware-platform': ['i', 0],
    'operating-system': ['o', 0],
  });
  if (typeof o === 'number') return o;
  if (o.args.length) {
    c.err(`uname: extra operand ${quote(o.args[0]!)}\nTry 'uname --help' for more information.\n`);
    return 1;
  }
  const fields: [string, string][] = [
    ['s', 'Linux'],
    ['n', c.s.host.hostname],
    ['r', KERNEL],
    ['v', KERNEL_BUILD],
    ['m', 'x86_64'],
    ['p', 'x86_64'],
    ['i', 'x86_64'],
    ['o', 'GNU/Linux'],
  ];
  const all = o.has('a');
  const want = fields.filter(([k]) => all || o.has(k));
  c.out(`${(want.length ? want : [fields[0]!]).map(([, v]) => v).join(' ')}\n`);
  return 0;
};

const hms = (t: number) => {
  const d = new Date(t * 1000);
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`;
};

/** procps' uptime line: ` 15:37:48 up 8 min,  1 user,  load average: 0.07, 0.03, 0.01`. */
function uptimeLine(c: Call): string {
  const pg = c.s.playground;
  const up = uptimeSeconds(pg, server(c));
  const days = Math.floor(up / 86400);
  const hours = Math.floor(up / 3600) % 24;
  const mins = Math.floor(up / 60) % 60;
  let s = ` ${hms(now(pg))} up `;
  if (days) s += `${days} ${days === 1 ? 'day' : 'days'}, `;
  s += hours ? `${String(hours).padStart(2)}:${two(mins)}, ` : `${mins} min, `;
  const users = loggedIn(c) ? 1 : 0;
  s += `${String(users).padStart(2)} ${users === 1 ? 'user' : 'users'}, `;
  const la = loadAverage(pg, server(c));
  return `${s} load average: ${la.map((n) => n.toFixed(2)).join(', ')}`;
}

export const uptime: Cmd = (c) => {
  const o = opts(c, 'uptime', 'psV', { pretty: ['p', 0], since: ['s', 0] });
  if (typeof o === 'number') return o;
  const pg = c.s.playground;
  if (o.has('s')) {
    const d = new Date(bootTime(pg, server(c)) * 1000);
    c.out(`${d.toISOString().slice(0, 10)} ${hms(bootTime(pg, server(c)))}\n`);
    return 0;
  }
  if (o.has('p')) {
    const up = uptimeSeconds(pg, server(c));
    const parts: string[] = [];
    const days = Math.floor(up / 86400);
    const hours = Math.floor(up / 3600) % 24;
    const mins = Math.floor(up / 60) % 60;
    if (days) parts.push(`${days} ${days === 1 ? 'day' : 'days'}`);
    if (hours) parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`);
    if (mins || !parts.length) parts.push(`${mins} ${mins === 1 ? 'minute' : 'minutes'}`);
    c.out(`up ${parts.join(', ')}\n`);
    return 0;
  }
  c.out(uptimeLine(c) + '\n');
  return 0;
};

/** w without the FROM column, as RHEL's procps shows it. */
export const w: Cmd = (c) => {
  const o = opts(c, 'w', 'hsfiou', {
    'no-header': ['h', 0],
    short: ['s', 0],
    from: ['f', 0],
  });
  if (typeof o === 'number') return o;
  if (!o.has('h')) {
    c.out(uptimeLine(c) + '\n');
    c.out('USER     TTY        LOGIN@   IDLE   JCPU   PCPU WHAT\n');
  }
  if (loggedIn(c)) {
    const at = server(c).lastLogin ?? c.s.playground.start;
    const d = new Date(at * 1000);
    const what = c.argv.join(' ');
    c.out(
      `cloud-us pts/0     ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}    0.00s  0.02s  0.00s ${what}\n`,
    );
  }
  return 0;
};

export const who: Cmd = (c) => {
  const o = opts(c, 'who', 'bqHmuT', { boot: ['b', 0], heading: ['H', 0] });
  if (typeof o === 'number') return o;
  const iso = (t: number) => {
    const d = new Date(t * 1000);
    return `${d.toISOString().slice(0, 10)} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
  };
  if (o.has('b')) {
    c.out(`         system boot  ${iso(bootTime(c.s.playground, server(c)))}\n`);
    return 0;
  }
  if (loggedIn(c)) {
    const at = server(c).lastLogin ?? c.s.playground.start;
    c.out(`cloud-user pts/0        ${iso(at)} (10.0.0.1)\n`);
  }
  return 0;
};

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** strftime in en_US.UTF-8, the servers' locale, in UTC. */
export function strftime(fmt: string, t: number): string {
  const d = new Date(t * 1000);
  const H = d.getUTCHours();
  const f: Record<string, () => string> = {
    a: () => DAYS[d.getUTCDay()]!.slice(0, 3),
    A: () => DAYS[d.getUTCDay()]!,
    b: () => MONTHS[d.getUTCMonth()]!.slice(0, 3),
    h: () => MONTHS[d.getUTCMonth()]!.slice(0, 3),
    B: () => MONTHS[d.getUTCMonth()]!,
    c: () => strftime('%a %d %b %Y %r %Z', t),
    C: () => two(Math.floor(d.getUTCFullYear() / 100)),
    d: () => two(d.getUTCDate()),
    D: () => strftime('%m/%d/%y', t),
    e: () => String(d.getUTCDate()).padStart(2),
    F: () => strftime('%Y-%m-%d', t),
    H: () => two(H),
    I: () => two(H % 12 || 12),
    j: () =>
      String(Math.floor((t * 1000 - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000) + 1).padStart(
        3,
        '0',
      ),
    k: () => String(H).padStart(2),
    l: () => String(H % 12 || 12).padStart(2),
    m: () => two(d.getUTCMonth() + 1),
    M: () => two(d.getUTCMinutes()),
    n: () => '\n',
    N: () => '000000000',
    p: () => (H < 12 ? 'AM' : 'PM'),
    P: () => (H < 12 ? 'am' : 'pm'),
    r: () => strftime('%I:%M:%S %p', t),
    R: () => strftime('%H:%M', t),
    s: () => String(t),
    S: () => two(d.getUTCSeconds()),
    t: () => '\t',
    T: () => strftime('%H:%M:%S', t),
    u: () => String(d.getUTCDay() || 7),
    w: () => String(d.getUTCDay()),
    x: () => strftime('%m/%d/%Y', t),
    X: () => strftime('%r', t),
    y: () => two(d.getUTCFullYear() % 100),
    Y: () => String(d.getUTCFullYear()),
    z: () => '+0000',
    Z: () => 'UTC',
    '%': () => '%',
  };
  return fmt.replace(/%(:?)([A-Za-z%])/g, (all, colon: string, k: string) => {
    if (colon && k === 'z') return '+00:00';
    return f[k]?.() ?? all;
  });
}

/** The few date strings `date -d` gets in the lab. */
function parseDate(s: string, base: number): number | null {
  const v = s.trim().toLowerCase();
  const day = 86400;
  if (v === 'now' || v === 'today') return base;
  if (v === 'tomorrow') return base + day;
  if (v === 'yesterday') return base - day;
  let m = /^@(-?\d+)$/.exec(v);
  if (m) return +m[1]!;
  m = /^(\d+) (second|minute|hour|day|week)s? ago$/.exec(v);
  if (m)
    return base - +m[1]! * { second: 1, minute: 60, hour: 3600, day, week: 7 * day }[m[2] as 'day'];
  m = /^(\d{4})-(\d{2})-(\d{2})(?:[ t](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(v);
  if (m)
    return Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) / 1000;
  return null;
}

/** coreutils' sleep. It moves the lab clock on instead of keeping the learner waiting. */
export const sleep: Cmd = (c) => {
  const stop = unsupported(c, 'sleep', ['--help', '--version']);
  if (stop !== null) return stop;
  const o = opts(c, 'sleep', '', {});
  if (typeof o === 'number') return o;
  if (!o.args.length) {
    c.err("sleep: missing operand\nTry 'sleep --help' for more information.\n");
    return 1;
  }
  const unit: Record<string, number> = { '': 1, s: 1, m: 60, h: 3600, d: 86400 };
  let seconds = 0;
  let bad = false;
  for (const a of o.args) {
    const m = /^\+?((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|inf(?:inity)?)([smhd]?)$/i.exec(a);
    if (!m || !Object.hasOwn(unit, m[2]!)) {
      c.err(`sleep: invalid time interval ${quote(a)}\n`);
      bad = true;
    } else seconds += Number(m[1]!.replace(/^inf.*/i, 'Infinity')) * unit[m[2]!]!;
  }
  if (bad) {
    c.err("Try 'sleep --help' for more information.\n");
    return 1;
  }
  if (seconds > MAX_SLEEP) {
    c.info('(the lab sleeps a day at most, as nothing here could stop it earlier)');
    return 1;
  }
  c.s.playground.clock += seconds;
  return 0;
};
const MAX_SLEEP = 86400;

export const date: Cmd = (c) => {
  const o = opts(c, 'date', 'd:s:uRI::r:', {
    date: ['d', 1],
    set: ['s', 1],
    utc: ['u', 0],
    universal: ['u', 0],
    'rfc-email': ['R', 0],
    'iso-8601': ['I', 2],
    reference: ['r', 1],
  });
  if (typeof o === 'number') return o;
  let t = Math.floor(now(c.s.playground));
  const dv = o.val('d') ?? o.val('s');
  if (dv !== undefined) {
    const parsed = parseDate(dv, t);
    if (parsed === null) {
      c.err(`date: invalid date ${quote(dv)}\n`);
      return 1;
    }
    t = parsed;
  }
  if (o.val('r') !== undefined) {
    const path = resolvePath(c.s.host, o.val('r')!);
    const st = stat(c.s.host, path, c.user, true);
    if (typeof st === 'string') {
      c.err(`date: ${o.val('r')}: ${st}\n`);
      return 1;
    }
    t = Math.floor(st.node.mtime ?? t);
  }
  const fmtArg = o.args.find((a) => a.startsWith('+'));
  const extra = o.args.find((a) => !a.startsWith('+'));
  if (extra !== undefined) {
    c.err(`date: invalid date ${quote(extra)}\n`);
    return 1;
  }
  let status = 0;
  if (o.val('s') !== undefined) {
    if (c.user !== 'root') {
      c.err('date: cannot set date: Operation not permitted\n');
      status = 1;
    } else {
      c.info("(the lab's clock follows real time; chronyd would put it back anyway)");
    }
  }
  let fmt = '%a %b %e %r %Z %Y';
  if (fmtArg) fmt = fmtArg.slice(1);
  else if (o.has('R')) fmt = '%a, %d %b %Y %H:%M:%S %z';
  else if (o.has('I')) {
    const spec = o.val('I') ?? 'date';
    fmt = spec.startsWith('s')
      ? '%Y-%m-%dT%H:%M:%S%:z'
      : spec.startsWith('m')
        ? '%Y-%m-%dT%H:%M%:z'
        : spec.startsWith('h')
          ? '%Y-%m-%dT%H%:z'
          : '%Y-%m-%d';
  }
  c.out(strftime(fmt, t) + '\n');
  return status;
};

/** lsblk's sizes: powers of 1024, one decimal unless whole, rounded. */
function lsblkSize(bytes: number): string {
  const units = 'BKMGTP';
  let v = bytes;
  let k = 0;
  while (v >= 1024 && k < units.length - 1) {
    v /= 1024;
    k++;
  }
  const r = Math.round(v * 10) / 10;
  return `${Number.isInteger(r) ? r : r.toFixed(1)}${units[k]}`;
}

export const lsblk: Cmd = (c) => {
  const o = opts(c, 'lsblk', 'fo:lpanbdm', {
    fs: ['f', 0],
    output: ['o', 1],
    list: ['l', 0],
    paths: ['p', 0],
    all: ['a', 0],
    noheadings: ['n', 0],
    bytes: ['b', 0],
    nodeps: ['d', 0],
  });
  if (typeof o === 'number') return o;
  const cols = o.has('f')
    ? ['NAME', 'FSTYPE', 'FSVER', 'LABEL', 'UUID', 'FSAVAIL', 'FSUSE%', 'MOUNTPOINTS']
    : (o.val('o')?.toUpperCase().split(',') ?? [
        'NAME',
        'MAJ:MIN',
        'RM',
        'SIZE',
        'RO',
        'TYPE',
        'MOUNTPOINTS',
      ]);
  const known = [
    'NAME',
    'MAJ:MIN',
    'RM',
    'SIZE',
    'RO',
    'TYPE',
    'MOUNTPOINTS',
    'MOUNTPOINT',
    'FSTYPE',
    'FSVER',
    'LABEL',
    'UUID',
    'FSAVAIL',
    'FSUSE%',
  ];
  const bad = cols.find((k) => !known.includes(k));
  if (bad) {
    c.err(`lsblk: unknown column: ${bad}\n`);
    return 1;
  }
  const ms = mounts(c.s.playground, server(c), loggedIn(c));
  const size = (b: number) => (o.has('b') ? String(b) : lsblkSize(b));
  const rows: Record<string, string>[] = [];
  const disk = DISK;
  rows.push({
    NAME: disk.name,
    'MAJ:MIN': disk.majMin,
    RM: '0',
    SIZE: size(disk.size),
    RO: '0',
    TYPE: 'disk',
  });
  if (!o.has('d')) {
    disk.parts.forEach((p, k) => {
      const m = ms.find((x) => x.target === p.mount && x.source === `/dev/${p.name}`);
      const tree = o.has('l') ? '' : k === disk.parts.length - 1 ? '└─' : '├─';
      rows.push({
        NAME: tree + (o.has('p') ? `/dev/${p.name}` : p.name),
        'MAJ:MIN': p.majMin,
        RM: '0',
        SIZE: size(p.size),
        RO: '0',
        TYPE: 'part',
        MOUNTPOINTS: p.mount,
        MOUNTPOINT: p.mount,
        FSTYPE: p.fstype,
        FSVER: p.fstype === 'xfs' ? '' : p.fstype === 'vfat' ? 'FAT16' : '',
        LABEL: p.label,
        UUID: p.uuid,
        FSAVAIL: m ? lsblkSize((m.size - m.used) * 1024) : '',
        'FSUSE%': m ? `${Math.ceil((m.used * 100) / m.size)}%` : '',
      });
    });
  }
  if (o.has('p')) rows[0]!.NAME = `/dev/${disk.name}`;
  const right = new Set(['RM', 'SIZE', 'RO', 'FSAVAIL', 'FSUSE%']);
  const width = (k: string) => Math.max(k.length, ...rows.map((r) => [...(r[k] ?? '')].length));
  const line = (r: Record<string, string>, head: boolean) =>
    cols
      .map((k, j) => {
        const v = head ? k : (r[k] ?? '');
        if (j === cols.length - 1) return v;
        const pad = width(k) - [...v].length;
        return right.has(k) ? ' '.repeat(pad) + v : v + ' '.repeat(pad);
      })
      .join(' ');
  if (!o.has('n')) c.out(line({}, true) + '\n');
  for (const r of rows) c.out(line(r, false) + '\n');
  return 0;
};

export const df: Cmd = (c) => {
  const o = opts(c, 'df', 'hHTkiat:x:lP', {
    'human-readable': ['h', 0],
    si: ['H', 0],
    'print-type': ['T', 0],
    inodes: ['i', 0],
    all: ['a', 0],
    type: ['t', 1],
    'exclude-type': ['x', 1],
    local: ['l', 0],
    portability: ['P', 0],
  });
  if (typeof o === 'number') return o;
  let ms = mounts(c.s.playground, server(c), loggedIn(c));
  let status = 0;
  if (o.args.length) {
    const picked: Mount[] = [];
    for (const a of o.args) {
      const path = resolvePath(c.s.host, a);
      const st = stat(c.s.host, path, c.user, true);
      if (typeof st === 'string') {
        c.err(`df: ${a}: ${st}\n`);
        status = 1;
        continue;
      }
      const m = [...ms]
        .sort((x, y) => y.target.length - x.target.length)
        .find((x) => path === x.target || path.startsWith(x.target === '/' ? '/' : x.target + '/'));
      if (m) picked.push(m);
    }
    if (!picked.length) return status;
    ms = picked;
  }
  if (o.val('t')) ms = ms.filter((m) => m.type === o.val('t'));
  if (o.val('x')) ms = ms.filter((m) => m.type !== o.val('x'));
  const h = o.has('h');
  const inodes = o.has('i');
  const head = [
    'Filesystem',
    ...(o.has('T') ? ['Type'] : []),
    ...(inodes
      ? ['Inodes', 'IUsed', 'IFree', 'IUse%']
      : [h ? 'Size' : '1K-blocks', 'Used', h ? 'Avail' : 'Available', 'Use%']),
    'Mounted on',
  ];
  const num = (kb: number) => (h ? (kb ? human(kb * 1024) : '0') : String(kb));
  const pct = (used: number, size: number) => (size ? `${Math.ceil((used * 100) / size)}%` : '-');
  const rows = ms.map((m) => [
    m.source,
    ...(o.has('T') ? [m.type] : []),
    ...(inodes
      ? [String(m.inodes), String(m.iused), String(m.inodes - m.iused), pct(m.iused, m.inodes)]
      : [num(m.size), num(m.used), num(m.size - m.used), pct(m.used, m.size)]),
    m.target,
  ]);
  const min: Record<string, number> = {
    Filesystem: 14,
    Type: 4,
    Size: 5,
    Used: 5,
    Avail: 5,
    'Use%': 4,
  };
  const widths = head.map((k, j) =>
    Math.max(min[k] ?? k.length, k.length, ...rows.map((r) => r[j]!.length)),
  );
  const fmt = (r: string[]) =>
    r
      .map((v, j) => {
        if (j === r.length - 1) return v;
        return j === 0 || head[j] === 'Type' ? v.padEnd(widths[j]!) : v.padStart(widths[j]!);
      })
      .join(' ');
  c.out(fmt(head) + '\n');
  for (const r of rows) c.out(fmt(r) + '\n');
  return status;
};

/** free -h: the first of `3.6Gi` or `735Mi` that fits in four characters. */
function freeHuman(kb: number): string {
  if (kb === 0) return '0B';
  const units = ['K', 'M', 'G', 'T', 'P'];
  for (let k = 0; k < units.length; k++) {
    const v = (kb * 1024) / 1024 ** (k + 1);
    const one = `${v.toFixed(1)}${units[k]}`;
    if (one.length <= 4) return one + 'i';
    const whole = `${Math.floor(v)}${units[k]}`;
    if (whole.length <= 4) return whole + 'i';
  }
  return `${kb}K`;
}

export const free: Cmd = (c) => {
  const o = opts(c, 'free', 'bkmghwt', {
    bytes: ['b', 0],
    kibi: ['k', 0],
    mebi: ['m', 0],
    gibi: ['g', 0],
    human: ['h', 0],
    wide: ['w', 0],
    total: ['t', 0],
  });
  if (typeof o === 'number') return o;
  const m = memory(server(c));
  const conv = (kb: number) =>
    o.has('h')
      ? freeHuman(kb)
      : o.has('b')
        ? String(kb * 1024)
        : o.has('m')
          ? String(Math.floor(kb / 1024))
          : o.has('g')
            ? String(Math.floor(kb / 1024 / 1024))
            : String(kb);
  const col = (s: string) => s.padStart(12);
  const wide = o.has('w');
  const head = [
    'total',
    'used',
    'free',
    'shared',
    ...(wide ? ['buffers', 'cache'] : ['buff/cache']),
    'available',
  ];
  c.out(' '.repeat(8) + head.map(col).join('') + '\n');
  const mem = [
    m.total,
    m.used,
    m.free,
    m.shared,
    ...(wide ? [m.buffers, m.cache] : [m.buffers + m.cache]),
    m.available,
  ];
  c.out('Mem:    ' + mem.map((n) => col(conv(n))).join('') + '\n');
  c.out('Swap:   ' + [0, 0, 0].map((n) => col(conv(n))).join('') + '\n');
  if (o.has('t')) {
    c.out('Total:  ' + [m.total, m.used, m.free].map((n) => col(conv(n))).join('') + '\n');
  }
  return 0;
};

export const nproc: Cmd = (c) => {
  const o = opts(c, 'nproc', '', { all: ['a', 0], ignore: ['i', 1] });
  if (typeof o === 'number') return o;
  c.out(`${Math.max(1, CPUS - Number(o.val('i') ?? 0))}\n`);
  return 0;
};
