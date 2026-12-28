import type { Proc } from '../machine';
import { MEM_TOTAL_KB, loadAverage, memory, processes, uptimeSeconds } from '../machine';
import type { Server } from '../playground';
import type { Call, Cmd } from '../shell/run';
import { COLUMNS } from '../term';
import { now } from '../time';
import { opts } from './fileops';
import { posixRegExp } from './regex';
import { loggedIn } from './sysinfo';

const server = (c: Call) => c.s.host as Server;
const two = (n: number) => String(n).padStart(2, '0');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The process table as the caller sees it: what runs on the server, plus this command and the
 * rest of its pipeline (`ps aux | grep mongod` lists the grep too), with PIDs taken now.
 */
function table(c: Call): { procs: Proc[]; self: Proc } {
  const sv = server(c);
  const pg = c.s.playground;
  const login = loggedIn(c);
  const procs = processes(pg, sv, login);
  const shellPid = login ? (sv.shell.pid ?? 0) : 0;
  const pipe = c.s.pipe ?? { stages: [c.argv], index: 0 };
  const base = sv.systemd.nextPid;
  sv.systemd.nextPid += pipe.stages.length + (c.user !== sv.shell.user ? 1 : 0);
  const t = now(pg);
  const tty = login ? 'pts/0' : '?';
  let self: Proc | null = null;
  let parent = shellPid;
  if (c.user !== sv.shell.user) {
    // sudo stays as the parent of the command it runs.
    const pid = base + pipe.stages.length;
    procs.push(mk(pid, shellPid, 'root', t, 'sudo', `sudo ${c.argv.join(' ')}`, tty, 'S+'));
    parent = pid;
  }
  pipe.stages.forEach((words, k) => {
    const me = k === pipe.index;
    const argv = me ? c.argv : words;
    const p = mk(
      base + k,
      me ? parent : shellPid,
      me ? c.user : sv.shell.user,
      t,
      (argv[0] ?? sv.shell.arg0 ?? 'bash').split('/').pop()!,
      argv.join(' '),
      tty,
      me ? 'R+' : 'S+',
    );
    procs.push(p);
    if (me) self = p;
  });
  return { procs: procs.sort((a, b) => a.pid - b.pid), self: self! };
}

function mk(
  pid: number,
  ppid: number,
  user: string,
  start: number,
  comm: string,
  cmd: string,
  tty: string,
  stat: string,
): Proc {
  return {
    pid,
    ppid,
    user,
    start,
    comm: comm.slice(0, 15),
    cmd,
    tty,
    stat,
    vsz: 7_260,
    rss: 3_928,
    shr: 3_456,
    cpu: 0,
  };
}

/** ps's user column: names longer than 8 are cut to 7 and a `+`. */
const user8 = (u: string) => (u.length > 8 ? u.slice(0, 7) + '+' : u);

/** START and STIME: the time today, else the month and day. */
function startCol(start: number, t: number): string {
  const d = new Date(start * 1000);
  if (Math.floor(start / 86400) === Math.floor(t / 86400))
    return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
  return `${MON[d.getUTCMonth()]}${two(d.getUTCDate())}`;
}

const cpuTime = (s: number) =>
  `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(Math.floor(s) % 60)}`;

export const ps: Cmd = (c) => {
  const raw = c.argv.slice(1);
  // BSD style (aux) or UNIX style (-ef).
  const bsd = raw.length === 1 && /^[a-z]+$/.test(raw[0]!) && raw[0] !== '';
  if (bsd && !/^[aux]+$/.test(raw[0]!)) {
    c.err(
      'error: unsupported option (BSD syntax)\n\nUsage:\n ps [options]\n\n' +
        " Try 'ps --help <simple|list|output|threads|misc|all>'\n" +
        "  or 'ps --help <s|l|o|t|m|a>'\n for additional help text.\n\nFor more details see ps(1).\n",
    );
    return 1;
  }
  const o = bsd
    ? null
    : opts(c, 'ps', 'efAaC:u:U:p:o:Fly', {
        sort: ['S', 1],
        forest: ['T', 0],
        'no-headers': ['N0', 0],
        'no-heading': ['N0', 0],
        pid: ['p', 1],
      });
  if (typeof o === 'number') return o;
  // Bare numbers are PIDs, as with -p: `ps -o comm 1`.
  const pidArgs = o
    ? o.args.filter((a) => /^\d+(,\d+)*$/.test(a)).flatMap((a) => a.split(','))
    : [];
  const noHeaders = !!o?.has('N0');
  const { procs, self } = table(c);
  const t = now(c.s.playground);
  const out: string[] = [];
  const cut = (line: string) => (c.tty ? line.slice(0, COLUMNS) : line);
  if (bsd) {
    out.push('USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND');
    for (const p of procs) {
      const elapsed = Math.max(1, t - p.start);
      const pcpu = Math.min(99.9, (p.cpu / elapsed) * 100);
      const pmem = (p.rss / MEM_TOTAL_KB) * 100;
      const time = `${Math.floor(p.cpu / 60)}:${two(Math.floor(p.cpu) % 60)}`;
      out.push(
        cut(
          `${user8(p.user).padEnd(8)} ${String(p.pid).padStart(7)} ${pcpu.toFixed(1).padStart(4)} ${pmem.toFixed(1).padStart(4)} ` +
            `${String(p.vsz).padStart(6)} ${String(p.rss).padStart(5)} ${p.tty.padEnd(8)} ${p.stat.padEnd(4)} ` +
            `${startCol(p.start, t).padStart(5)} ${time.padStart(6)} ${p.cmd}`,
        ),
      );
    }
    c.out(out.map((l) => l + '\n').join(''));
    return 0;
  }
  let pick = procs;
  const all = o!.has('e') || o!.has('A');
  if (o!.val('C') !== undefined)
    pick = procs.filter((p) => o!.val('C')!.split(',').includes(p.comm));
  else if (o!.val('u') !== undefined || o!.val('U') !== undefined) {
    const users = (o!.val('u') ?? o!.val('U'))!.split(',');
    pick = procs.filter((p) => users.includes(p.user));
  } else if (o!.val('p') !== undefined || pidArgs.length) {
    const pids = [...(o!.val('p')?.split(',') ?? []), ...pidArgs].map(Number);
    pick = procs.filter((p) => pids.includes(p.pid));
  } else if (!all) pick = procs.filter((p) => p.tty === self.tty && p.user === self.user);
  if (o!.val('o') !== undefined) {
    const fields = o!.val('o')!.split(',');
    const cols: Record<string, [string, (p: Proc) => string, boolean]> = {
      pid: ['PID', (p) => String(p.pid), true],
      ppid: ['PPID', (p) => String(p.ppid), true],
      user: ['USER', (p) => user8(p.user), false],
      comm: ['COMMAND', (p) => p.comm, false],
      cmd: ['CMD', (p) => p.cmd, false],
      args: ['COMMAND', (p) => p.cmd, false],
      rss: ['RSS', (p) => String(p.rss), true],
      vsz: ['VSZ', (p) => String(p.vsz), true],
      '%mem': ['%MEM', (p) => ((p.rss / MEM_TOTAL_KB) * 100).toFixed(1), true],
      '%cpu': ['%CPU', (p) => ((p.cpu / Math.max(1, t - p.start)) * 100).toFixed(1), true],
      stat: ['STAT', (p) => p.stat, false],
      tty: ['TT', (p) => p.tty, false],
      etime: ['ELAPSED', (p) => cpuTime(t - p.start).replace(/^00:/, ''), true],
    };
    const bad = fields.find((f) => !cols[f]);
    if (bad) {
      c.err(`error: unknown user-defined format specifier "${bad}"\n`);
      return 1;
    }
    const minW: Record<string, number> = {
      pid: 7,
      ppid: 7,
      user: 8,
      rss: 5,
      vsz: 6,
      '%mem': 4,
      '%cpu': 4,
      stat: 4,
      tty: 8,
      etime: 11,
    };
    const line = (vals: string[]) =>
      vals
        .map((v, k) => {
          const f = fields[k]!;
          if (k === vals.length - 1 && !cols[f]![2]) return v;
          const w = Math.max(minW[f] ?? 0, cols[f]![0].length);
          return cols[f]![2] ? v.padStart(w) : v.padEnd(w);
        })
        .join(' ');
    if (!noHeaders) c.out(cut(line(fields.map((f) => cols[f]![0]))) + '\n');
    for (const p of pick) c.out(cut(line(fields.map((f) => cols[f]![1](p)))) + '\n');
    return pick.length ? 0 : 1;
  }
  if (o!.has('f') || o!.has('F')) {
    if (!noHeaders) out.push('UID          PID    PPID  C STIME TTY          TIME CMD');
    for (const p of pick) {
      const c100 = Math.floor((p.cpu / Math.max(1, t - p.start)) * 100);
      out.push(
        cut(
          `${user8(p.user).padEnd(8)} ${String(p.pid).padStart(7)} ${String(p.ppid).padStart(7)} ${String(c100).padStart(2)} ` +
            `${startCol(p.start, t)} ${p.tty.padEnd(8)} ${cpuTime(p.cpu)} ${p.cmd}`,
        ),
      );
    }
  } else {
    if (!noHeaders) out.push('    PID TTY          TIME CMD');
    for (const p of pick)
      out.push(`${String(p.pid).padStart(7)} ${p.tty.padEnd(8)} ${cpuTime(p.cpu)} ${p.comm}`);
  }
  c.out(out.map((l) => l + '\n').join(''));
  return pick.length ? 0 : 1;
};

export const pgrep: Cmd = (c) => {
  const o = opts(
    c,
    'pgrep',
    'alfxu:U:nod:c',
    {
      'list-full': ['a', 0],
      'list-name': ['l', 0],
      full: ['f', 0],
      exact: ['x', 0],
      euid: ['u', 1],
      uid: ['U', 1],
      newest: ['n', 0],
      oldest: ['o', 0],
      delimiter: ['d', 1],
      count: ['c', 0],
    },
    2,
  );
  if (typeof o === 'number') return o;
  const pattern = o.args[0];
  const users = (o.val('u') ?? o.val('U'))?.split(',');
  if (pattern === undefined && !users) {
    c.err("pgrep: no matching criteria specified\nTry `pgrep --help' for more information.\n");
    return 2;
  }
  let re: RegExp | null = null;
  if (pattern !== undefined) {
    const r = posixRegExp(o.has('x') ? `^(${pattern})$` : pattern, true, '');
    if (!(r instanceof RegExp)) {
      c.err(`pgrep: ${r.error}\n`);
      return 2;
    }
    re = r;
  }
  const { procs, self } = table(c);
  let hits = procs.filter(
    (p) =>
      p.pid !== self.pid &&
      (!users || users.includes(p.user)) &&
      (!re || re.test(o.has('f') ? p.cmd : p.comm)),
  );
  if (o.has('n')) hits = hits.slice(-1);
  if (o.has('o')) hits = hits.slice(0, 1);
  if (o.has('c')) {
    c.out(`${hits.length}\n`);
    return hits.length ? 0 : 1;
  }
  const sep = o.val('d') ?? '\n';
  const text = hits
    .map((p) =>
      o.has('a') ? `${p.pid} ${p.cmd}` : o.has('l') ? `${p.pid} ${p.comm}` : String(p.pid),
    )
    .join(sep);
  if (hits.length) c.out(text + '\n');
  return hits.length ? 0 : 1;
};

export const top: Cmd = (c) => {
  const o = opts(c, 'top', 'bn:d:p:u:cHi1Eew:o:', {});
  if (typeof o === 'number') return o;
  const sv = server(c);
  const pg = c.s.playground;
  const { procs, self } = table(c);
  self.comm = 'top';
  const t = now(pg);
  const up = uptimeSeconds(pg, server(c));
  const days = Math.floor(up / 86400);
  const hours = Math.floor(up / 3600) % 24;
  const mins = Math.floor(up / 60) % 60;
  const d = new Date(t * 1000);
  const users = loggedIn(c) ? 1 : 0;
  const la = loadAverage(pg, sv)
    .map((n) => n.toFixed(2))
    .join(', ');
  const upText = `${days ? `${days} ${days === 1 ? 'day' : 'days'}, ` : ''}${hours ? `${String(hours).padStart(2)}:${two(mins)}` : `${mins} min`}`;
  const m = memory(sv);
  const mb = (kb: number) => (kb / 1024).toFixed(1).padStart(8);
  const lines = [
    `top - ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} up ${upText}, ${String(users).padStart(2)} ${users === 1 ? 'user' : 'users'},  load average: ${la}`,
    `Tasks: ${String(procs.length).padStart(3)} total,   1 running, ${String(procs.length - 1).padStart(3)} sleeping,   0 stopped,   0 zombie`,
    '%Cpu(s):  0.0 us,  0.0 sy,  0.0 ni,100.0 id,  0.0 wa,  0.0 hi,  0.0 si,  0.0 st',
    `MiB Mem : ${mb(m.total)} total, ${mb(m.free)} free, ${mb(m.used)} used, ${mb(m.buffers + m.cache)} buff/cache`,
    `MiB Swap: ${mb(0)} total, ${mb(0)} free, ${mb(0)} used. ${mb(m.available)} avail Mem `,
    '',
    '    PID USER      PR  NI    VIRT    RES    SHR S  %CPU  %MEM     TIME+ COMMAND',
  ];
  const rows = procs.map((p) => {
    const idle = p.stat.startsWith('I');
    const state = p.pid === self.pid ? 'R' : idle ? 'I' : 'S';
    const cpuS = p.cpu;
    const time = `${Math.floor(cpuS / 60)}:${two(Math.floor(cpuS) % 60)}.${two(Math.floor((cpuS * 100) % 100))}`;
    const line =
      `${String(p.pid).padStart(7)} ${user8(p.user).padEnd(8)} ${(idle ? '0' : '20').padStart(3)} ${(idle ? '-20' : '0').padStart(3)} ` +
      `${String(p.vsz).padStart(7)} ${String(p.rss).padStart(6)} ${String(p.shr).padStart(6)} ${state} ` +
      `${'0.0'.padStart(5)} ${((p.rss / MEM_TOTAL_KB) * 100).toFixed(1).padStart(5)} ${time.padStart(9)} `;
    const room = COLUMNS - line.length;
    return line + (p.comm.length > room ? p.comm.slice(0, room - 1) + '+' : p.comm);
  });
  const batch = o.has('b');
  // Without -b top takes the 24-row terminal: the header and as many processes as fit.
  const shown = batch ? rows : rows.slice(0, 24 - lines.length);
  c.out([...lines, ...shown].map((l) => l + '\n').join(''));
  if (!batch && c.tty) c.info('(top keeps refreshing until you press q; the lab shows one screen)');
  return 0;
};
