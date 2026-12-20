import { children, readFile, resolvePath, writeFile } from '../fs';
import {
  CPUS,
  hexId,
  loadAverage,
  loginPids,
  memory,
  processes,
  PROC_VERSION,
  uptimeSeconds,
} from '../machine';
import type { Host, Playground, Server, ShellState } from '../playground';
import type { Call, Cmd } from '../shell/run';
import { bash } from '../shell/run';
import { shortLine } from '../systemd/journal';
import { relative, timestamp } from '../systemd/format';
import { collate } from '../collate';
import { now } from '../time';
import { LAPTOP_IP } from '../net';

const server = (c: Call) => c.s.host as Server;

// ---------------------------------------------------------------------------------------------
// sysctl

const keyPath = (key: string) => `/proc/sys/${key.replace(/\./g, '/')}`;
const pathKey = (path: string) => path.slice('/proc/sys/'.length).replace(/\//g, '.');

function sysctlKeys(host: Host): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const n of children(host, dir)) {
      const p = `${dir}/${n}`;
      if (p in host.fs.dirs) walk(p);
      else out.push(pathKey(p));
    }
  };
  walk('/proc/sys');
  out.push('kernel.hostname');
  return out.sort(collate);
}

export const sysctl: Cmd = (c) => {
  const argv = c.argv.slice(1);
  const flags = new Set<string>();
  const items: string[] = [];
  let file: string | null = null;
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k]!;
    if (a === '--system') flags.add('system');
    else if (a === '-p' || a === '--load' || a === '-f') {
      flags.add('p');
      if (argv[k + 1] && !argv[k + 1]!.startsWith('-')) file = argv[++k]!;
    } else if (a.startsWith('--load=')) {
      flags.add('p');
      file = a.slice(7);
    } else if (/^-[anNqweAX]+$/.test(a))
      for (const ch of a.slice(1)) flags.add(ch === 'A' || ch === 'X' ? 'a' : ch);
    else if (a.startsWith('-')) {
      c.err(`sysctl: invalid option -- '${a.replace(/^-+/, '')[0]}'\n`);
      c.err('Usage:\n sysctl [options] [variable[=value] ...]\n');
      return 1;
    } else items.push(a);
  }
  const sv = server(c);
  const show = (key: string): number => {
    const r =
      key === 'kernel.hostname'
        ? { content: sv.hostname + '\n' }
        : readFile(sv, keyPath(key), c.user);
    if ('error' in r) {
      if (r.error === 'Permission denied') c.err(`sysctl: permission denied on key '${key}'\n`);
      else if (!flags.has('e')) c.err(`sysctl: cannot stat ${keyPath(key)}: ${r.error}\n`);
      return flags.has('e') ? 0 : 1;
    }
    const v = r.content.replace(/\n$/, '');
    c.out(flags.has('n') ? `${v}\n` : flags.has('N') ? `${key}\n` : `${key} = ${v}\n`);
    return 0;
  };
  const set = (key: string, value: string): number => {
    if (key === 'kernel.hostname') {
      if (c.user !== 'root') {
        c.err(`sysctl: permission denied on key "${key}"\n`);
        return 1;
      }
      sv.hostname = value;
    } else {
      const path = keyPath(key);
      if (!(path in sv.fs.files)) {
        c.err(`sysctl: cannot stat ${path}: No such file or directory\n`);
        return 1;
      }
      const e = writeFile(sv, path, value + '\n', false, c.user);
      if (e === 'Permission denied') {
        c.err(`sysctl: permission denied on key "${key}"\n`);
        return 1;
      }
      if (e) {
        // procps reports the kernel's refusal but carries on with status 0.
        c.err(`sysctl: setting key "${key}": ${e}\n`);
        return 0;
      }
    }
    if (!flags.has('q')) c.out(`${key} = ${value}\n`);
    return 0;
  };
  const load = (path: string): number => {
    const r = readFile(sv, resolvePath(sv, path), c.user);
    if ('error' in r) {
      c.err(`sysctl: cannot open "${path}": ${r.error}\n`);
      return 1;
    }
    let st = 0;
    for (const raw of r.content.split('\n')) {
      const line = raw.trim();
      if (!line || line.startsWith('#') || line.startsWith(';')) continue;
      const eq = line.indexOf('=');
      if (eq < 0) continue;
      st = Math.max(st, set(line.slice(0, eq).trim().replace(/^-/, ''), line.slice(eq + 1).trim()));
    }
    return st;
  };
  if (flags.has('system')) {
    const dir = '/etc/sysctl.d';
    const files = children(sv, dir)
      .filter((n) => n.endsWith('.conf'))
      .sort()
      .map((n) => `${dir}/${n}`);
    let st = 0;
    for (const f of [...files, '/etc/sysctl.conf']) {
      c.out(`* Applying ${f} ...\n`);
      st = Math.max(st, load(f));
    }
    if (c.tty) c.info("(the image's own files in /usr/lib/sysctl.d are left out)");
    return st;
  }
  if (flags.has('p')) return load(file ?? '/etc/sysctl.conf');
  if (flags.has('a')) {
    let st = 0;
    for (const k of sysctlKeys(sv)) st = Math.max(st, show(k));
    return 0;
  }
  if (!items.length) {
    c.err('\nUsage:\n sysctl [options] [variable[=value] ...]\n\n');
    c.info('(the real sysctl lists its options here)');
    return 1;
  }
  let status = 0;
  for (const item of items) {
    const eq = item.indexOf('=');
    if (eq >= 0) status = Math.max(status, set(item.slice(0, eq), item.slice(eq + 1)));
    else if (flags.has('w')) {
      c.err(`sysctl: "${item}" must be of the form name=value\n`);
      status = 1;
    } else status = Math.max(status, show(item.replace(/\//g, '.')));
  }
  return status;
};

// ---------------------------------------------------------------------------------------------
// ulimit, and the limits /proc shows

interface Limit {
  opt: string;
  label: string;
  unit: string;
  /** /proc/PID/limits: its name and unit there, and how many bytes one ulimit unit is. */
  proc: string;
  procUnit: string;
  scale: number;
}

const LIMITS: Limit[] = [
  {
    opt: 'R',
    label: 'real-time non-blocking time',
    unit: 'microseconds',
    proc: '',
    procUnit: '',
    scale: 1,
  },
  {
    opt: 'c',
    label: 'core file size',
    unit: 'blocks',
    proc: 'Max core file size',
    procUnit: 'bytes',
    scale: 512,
  },
  {
    opt: 'd',
    label: 'data seg size',
    unit: 'kbytes',
    proc: 'Max data size',
    procUnit: 'bytes',
    scale: 1024,
  },
  {
    opt: 'e',
    label: 'scheduling priority',
    unit: '',
    proc: 'Max nice priority',
    procUnit: '',
    scale: 1,
  },
  {
    opt: 'f',
    label: 'file size',
    unit: 'blocks',
    proc: 'Max file size',
    procUnit: 'bytes',
    scale: 512,
  },
  {
    opt: 'i',
    label: 'pending signals',
    unit: '',
    proc: 'Max pending signals',
    procUnit: 'signals',
    scale: 1,
  },
  {
    opt: 'l',
    label: 'max locked memory',
    unit: 'kbytes',
    proc: 'Max locked memory',
    procUnit: 'bytes',
    scale: 1024,
  },
  {
    opt: 'm',
    label: 'max memory size',
    unit: 'kbytes',
    proc: 'Max resident set',
    procUnit: 'bytes',
    scale: 1024,
  },
  { opt: 'n', label: 'open files', unit: '', proc: 'Max open files', procUnit: 'files', scale: 1 },
  { opt: 'p', label: 'pipe size', unit: '512 bytes', proc: '', procUnit: '', scale: 1 },
  {
    opt: 'q',
    label: 'POSIX message queues',
    unit: 'bytes',
    proc: 'Max msgqueue size',
    procUnit: 'bytes',
    scale: 1,
  },
  {
    opt: 'r',
    label: 'real-time priority',
    unit: '',
    proc: 'Max realtime priority',
    procUnit: '',
    scale: 1,
  },
  {
    opt: 's',
    label: 'stack size',
    unit: 'kbytes',
    proc: 'Max stack size',
    procUnit: 'bytes',
    scale: 1024,
  },
  {
    opt: 't',
    label: 'cpu time',
    unit: 'seconds',
    proc: 'Max cpu time',
    procUnit: 'seconds',
    scale: 1,
  },
  {
    opt: 'u',
    label: 'max user processes',
    unit: '',
    proc: 'Max processes',
    procUnit: 'processes',
    scale: 1,
  },
  {
    opt: 'v',
    label: 'virtual memory',
    unit: 'kbytes',
    proc: 'Max address space',
    procUnit: 'bytes',
    scale: 1024,
  },
  { opt: 'x', label: 'file locks', unit: '', proc: 'Max file locks', procUnit: 'locks', scale: 1 },
];

/** max_threads / 2 for 4 GiB: the default for processes and pending signals. Illustrative. */
const NPROC = 14837;

/**
 * A login's limits on the image: systemd's defaults for services (sshd passes them on), with
 * 1024 open files soft and 524288 hard. [soft, hard]; -1 is unlimited.
 */
function loginLimits(): Record<string, [number, number]> {
  return {
    R: [-1, -1],
    c: [0, -1],
    d: [-1, -1],
    e: [0, 0],
    f: [-1, -1],
    i: [NPROC, NPROC],
    l: [8192, 8192],
    m: [-1, -1],
    n: [1024, 524288],
    p: [8, 8],
    q: [819200, 819200],
    r: [0, 0],
    s: [8192, -1],
    t: [-1, -1],
    u: [NPROC, NPROC],
    v: [-1, -1],
    x: [-1, -1],
  };
}

/** mongod.service's Limit settings from MongoDB's unit file, over systemd's defaults. */
function mongodLimits(): Record<string, [number, number]> {
  const l = loginLimits();
  return {
    ...l,
    c: [0, -1],
    f: [-1, -1],
    t: [-1, -1],
    v: [-1, -1],
    l: [-1, -1],
    n: [64000, 64000],
    u: [64000, 64000],
  };
}

function shellLimits(sh: ShellState): Record<string, [number, number]> {
  const base = loginLimits();
  for (const [k, v] of Object.entries(sh.limits ?? {})) base[k] = v;
  return base;
}

const shown = (n: number) => (n < 0 ? 'unlimited' : String(n));

export const ulimit: Cmd = (c) => {
  const sh = c.s.host.shell;
  let soft = true;
  let hard = false;
  let all = false;
  const which: string[] = [];
  let value: string | undefined;
  for (const a of c.argv.slice(1)) {
    if (a.startsWith('-')) {
      for (const ch of a.slice(1)) {
        if (ch === 'S') soft = true;
        else if (ch === 'H') {
          hard = true;
          soft = false;
        } else if (ch === 'a') all = true;
        else if (LIMITS.some((l) => l.opt === ch)) which.push(ch);
        else {
          c.err(
            `${bash(c.s)}: ulimit: -${ch}: invalid option\nulimit: usage: ulimit [-SHabcdefiklmnpqrstuvxPRT] [limit]\n`,
          );
          return 2;
        }
      }
    } else value = a;
  }
  const limits = shellLimits(sh);
  if (all) {
    // bash's printone(): the description in 20 columns, then the unit and option in 20.
    for (const l of LIMITS) {
      const unit = l.unit ? `(${l.unit}, -${l.opt}) ` : `(-${l.opt}) `;
      const [s, h] = limits[l.opt]!;
      c.out(`${l.label.padEnd(20)} ${unit.padStart(20)}${shown(hard ? h : s)}\n`);
    }
    return 0;
  }
  const opt = which[0] ?? 'f';
  const lim = LIMITS.find((l) => l.opt === opt)!;
  const [s, h] = limits[opt]!;
  if (value === undefined) {
    c.out(`${shown(hard ? h : s)}\n`);
    return 0;
  }
  const n = value === 'unlimited' ? -1 : /^\d+$/.test(value) ? Number(value) : NaN;
  if (Number.isNaN(n)) {
    c.err(`${bash(c.s)}: ulimit: ${value}: invalid number\n`);
    return 1;
  }
  const above = (x: number, y: number) => (y < 0 ? false : x < 0 || x > y);
  // Only root may raise a hard limit; anyone may set the soft one up to the hard one.
  if (c.user !== 'root' && (above(n, h) || (hard && above(n, h)))) {
    c.err(`${bash(c.s)}: ulimit: ${lim.label}: cannot modify limit: Operation not permitted\n`);
    return 1;
  }
  sh.limits = {
    ...(sh.limits ?? {}),
    [opt]: hard && !soft ? [Math.min(s < 0 ? n : s, n), n] : soft && !hard ? [n, h] : [n, n],
  };
  return 0;
};

/** /proc/PID/limits. */
function limitsFile(l: Record<string, [number, number]>): string {
  const row = (name: string, s: string, h: string, unit: string) =>
    `${name.padEnd(26)}${s.padEnd(21)}${h.padEnd(21)}${unit.padEnd(unit ? 10 : 0)}`;
  const val = (lim: Limit, n: number) => (n < 0 ? 'unlimited' : String(n * lim.scale));
  const out = [row('Limit', 'Soft Limit', 'Hard Limit', 'Units     ')];
  for (const name of [
    'Max cpu time',
    'Max file size',
    'Max data size',
    'Max stack size',
    'Max core file size',
    'Max resident set',
    'Max processes',
    'Max open files',
    'Max locked memory',
    'Max address space',
    'Max file locks',
    'Max pending signals',
    'Max msgqueue size',
    'Max nice priority',
    'Max realtime priority',
  ]) {
    const lim = LIMITS.find((x) => x.proc === name)!;
    const [s, h] = l[lim.opt]!;
    out.push(row(name, val(lim, s), val(lim, h), lim.procUnit ? lim.procUnit.padEnd(10) : ''));
  }
  out.push(row('Max realtime timeout', 'unlimited', 'unlimited', 'us        '));
  return out.join('\n') + '\n';
}

// ---------------------------------------------------------------------------------------------
// /proc

/** The files under /proc that change: computed from the server's state as they're read. */
export function procFile(pg: Playground, host: Host, path: string): string | undefined {
  if (!('systemd' in host)) return undefined;
  const sv = host as Server;
  switch (path) {
    case '/proc/meminfo': {
      const m = memory(sv);
      const rows: [string, number][] = [
        ['MemTotal', m.total],
        ['MemFree', m.free],
        ['MemAvailable', m.available],
        ['Buffers', m.buffers],
        ['Cached', m.cache - 60_000],
        ['SwapCached', 0],
        ['Active', 230_000 + (sv.mongod ? 120_000 : 0)],
        ['Inactive', 410_000],
        ['SwapTotal', 0],
        ['SwapFree', 0],
        ['Dirty', 24],
        ['AnonPages', m.used - 120_000],
        ['Shmem', m.shared],
        ['SReclaimable', 60_000],
        ['HugePages_Total', 0],
        ['Hugepagesize', 2048],
      ];
      return (
        rows
          .map(([k, v]) =>
            k.startsWith('HugePages')
              ? `${(k + ':').padEnd(16)}${String(v).padStart(7)}`
              : `${(k + ':').padEnd(16)}${String(v).padStart(8)} kB`,
          )
          .join('\n') + '\n'
      );
    }
    case '/proc/cpuinfo':
      return (
        Array.from({ length: CPUS }, (_, k) =>
          [
            `processor\t: ${k}`,
            'vendor_id\t: GenuineIntel',
            'cpu family\t: 6',
            'model\t\t: 85',
            'model name\t: Intel Xeon Processor (Cascadelake)',
            `cpu MHz\t\t: 2095.076`,
            'cache size\t: 16384 KB',
            `physical id\t: ${k}`,
            'siblings\t: 1',
            `core id\t\t: 0`,
            'cpu cores\t: 1',
            'flags\t\t: fpu vme de pse tsc msr pae mce cx8 apic sep mtrr pge mca cmov pat pse36 clflush mmx fxsr sse sse2 ss syscall nx pdpe1gb rdtscp lm constant_tsc rep_good nopl xtopology cpuid tsc_known_freq pni pclmulqdq ssse3 fma cx16 pcid sse4_1 sse4_2 x2apic movbe popcnt tsc_deadline_timer aes xsave avx f16c rdrand hypervisor lahf_lm abm 3dnowprefetch fsgsbase bmi1 avx2 smep bmi2 erms invpcid avx512f avx512dq rdseed adx smap clflushopt clwb avx512cd avx512bw avx512vl xsaveopt xsavec xgetbv1 arat pku ospke avx512_vnni',
            '',
          ].join('\n'),
        ).join('\n') + '\n'
      );
    case '/proc/loadavg': {
      const la = loadAverage(pg, sv);
      const count = processes(pg, sv, true).length;
      return `${la.map((n) => n.toFixed(2)).join(' ')} 1/${count + 40} ${sv.systemd.nextPid}\n`;
    }
    case '/proc/uptime': {
      const up = uptimeSeconds(pg);
      return `${up.toFixed(2)} ${(up * CPUS * 0.97).toFixed(2)}\n`;
    }
    case '/proc/version':
      return PROC_VERSION;
    case '/proc/sys/kernel/hostname':
      return sv.hostname + '\n';
    case '/proc/self/limits':
      return limitsFile(shellLimits(sv.shell));
  }
  const m = /^\/proc\/(\d+)\/limits$/.exec(path);
  if (m) {
    const pid = Number(m[1]);
    if (sv.mongod && sv.mongod.pid === pid) return limitsFile(mongodLimits());
    if (processes(pg, sv, true).some((p) => p.pid === pid) || pid === sv.shell.pid)
      return limitsFile(loginLimits());
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// systemctl status for the image's own services

const IMAGE_STATUS: Record<
  string,
  {
    desc: string;
    docs: string[];
    comm: string;
    extra?: (pid: number) => string[];
    mem: string;
    cpu: string;
  }
> = {
  'sshd.service': {
    desc: 'OpenSSH server daemon',
    docs: ['man:sshd(8)', 'man:sshd_config(5)'],
    comm: 'sshd',
    mem: '5.6M',
    cpu: '152ms',
  },
  'chronyd.service': {
    desc: 'NTP client/server',
    docs: ['man:chronyd(8)', 'man:chrony.conf(5)'],
    comm: 'chronyd',
    mem: '3.8M',
    cpu: '71ms',
  },
  'NetworkManager.service': {
    desc: 'Network Manager',
    docs: ['man:NetworkManager(8)'],
    comm: 'NetworkManager',
    mem: '10.5M',
    cpu: '247ms',
  },
};

/** status for sshd, chronyd or NetworkManager: running since boot. Returns null for others. */
export function imageStatus(c: Call, name: string): string | null {
  const info = IMAGE_STATUS[name];
  if (!info) return null;
  const sv = server(c);
  const pg = c.s.playground;
  const procs = processes(pg, sv, true);
  const p = procs.find((x) => x.comm === info.comm && x.ppid === 1)!;
  const since = p.start * 1000;
  const nowMs = now(pg) * 1000;
  const out = [
    `● ${name} - ${info.desc}`,
    `     Loaded: loaded (/usr/lib/systemd/system/${name}; enabled; preset: enabled)`,
    `     Active: active (running) since ${timestamp(since)}; ${relative(nowMs, since)}`,
    ...info.docs.map((d, k) => `${k ? '             ' : '       Docs: '}${d}`),
    `   Main PID: ${p.pid} (${info.comm})`,
    `     Memory: ${info.mem}`,
    `        CPU: ${info.cpu}`,
    `     CGroup: /system.slice/${name}`,
  ];
  const kids = procs.filter((x) => x.pid === p.pid);
  for (const [k, kid] of kids.entries()) {
    const cmd = kid.cmd.includes(' ') && info.comm === 'sshd' ? `"${kid.cmd}"` : kid.cmd;
    out.push(`             ${k === kids.length - 1 ? '└─' : '├─'}${kid.pid} ${cmd}`);
  }
  const host = sv.hostname;
  const ident = (who: string, pid: number) => ({ host, ident: who, pid, unit: name });
  const t = (s: number) => (p.start + s) * 1000;
  const entries: {
    t: number;
    host: string;
    ident: string;
    pid: number;
    unit: string;
    msg: string;
  }[] = [];
  const sd = (s: number, msg: string) => entries.push({ t: t(s), ...ident('systemd', 1), msg });
  if (info.comm === 'sshd') {
    sd(0, `Starting ${info.desc}...`);
    entries.push({ t: t(0), ...ident('sshd', p.pid), msg: 'Server listening on 0.0.0.0 port 22.' });
    entries.push({ t: t(0), ...ident('sshd', p.pid), msg: 'Server listening on :: port 22.' });
    sd(0, `Started ${info.desc}.`);
    if (sv.shell.pid !== undefined && pg.servers[pg.at ?? -1] === sv) {
      const l = loginPids(sv);
      const at = (sv.lastLogin ?? pg.start) * 1000;
      entries.push({
        t: at,
        ...ident('sshd-session', l.priv),
        msg: `Accepted publickey for cloud-user from ${LAPTOP_IP} port 50536 ssh2: ED25519 SHA256:${'Zk1hYk5vdEFSZWFsS2V5Rm9yVGhlTGFiMDAwMQ'}`,
      });
      entries.push({
        t: at,
        ...ident('sshd-session', l.priv),
        msg: 'pam_unix(sshd:session): session opened for user cloud-user(uid=1000) by cloud-user(uid=0)',
      });
    }
  } else if (info.comm === 'chronyd') {
    sd(-1, `Starting ${info.desc}...`);
    entries.push({
      t: t(0),
      ...ident('chronyd', p.pid),
      msg: 'chronyd version 4.8 starting (+CMDMON +NTP +REFCLOCK +RTC +PRIVDROP +SCFILTER +SIGND +ASYNCDNS +NTS +SECHASH +IPV6 +DEBUG)',
    });
    entries.push({ t: t(0), ...ident('chronyd', p.pid), msg: 'Loaded 0 symmetric keys' });
    entries.push({
      t: t(0),
      ...ident('chronyd', p.pid),
      msg: 'Using right/UTC timezone to obtain leap second data',
    });
    entries.push({ t: t(0), ...ident('chronyd', p.pid), msg: 'Loaded seccomp filter (level 2)' });
    sd(0, `Started ${info.desc}.`);
    entries.push({
      t: t(7),
      ...ident('chronyd', p.pid),
      msg: 'Selected source 162.159.200.1 (2.rhel.pool.ntp.org)',
    });
    entries.push({
      t: t(7),
      ...ident('chronyd', p.pid),
      msg: 'System clock TAI offset set to 37 seconds',
    });
  } else {
    sd(0, `Starting ${info.desc}...`);
    entries.push({
      t: t(0),
      ...ident('NetworkManager', p.pid),
      msg: `<info>  [${p.start}.0711] NetworkManager (version 1.54.4-3.el9) is starting... (boot:${hexId(`${sv.name}:boot:${pg.start}`)})`,
    });
    sd(0, `Started ${info.desc}.`);
    entries.push({
      t: t(1),
      ...ident('NetworkManager', p.pid),
      msg: `<info>  [${p.start + 1}.2245] device (eth0): state change: ip-config -> ip-check (reason 'none', sys-iface-state: 'managed')`,
    });
    entries.push({
      t: t(1),
      ...ident('NetworkManager', p.pid),
      msg: `<info>  [${p.start + 1}.2301] device (eth0): Activation: successful, device activated.`,
    });
    entries.push({
      t: t(1),
      ...ident('NetworkManager', p.pid),
      msg: `<info>  [${p.start + 1}.2310] manager: startup complete`,
    });
  }
  out.push('');
  let cut = false;
  for (const e of entries.slice(-10)) {
    const l = shortLine(e, 80);
    cut ||= l.cut;
    out.push(l.text);
  }
  if (cut) out.push('Hint: Some lines were ellipsized, use -l to show in full.');
  return out.join('\n') + '\n';
}
