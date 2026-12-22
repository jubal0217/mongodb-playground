import { collate } from '../collate';
import { contextOf, newContext } from '../contexts';
import {
  byteLength,
  canChange,
  children,
  fileNow,
  kernelOnly,
  newDirPath,
  parentOf,
  resolvePath,
  stat,
  stickyBlocks,
  touchDir,
} from '../fs';
import { IMAGE_BUILT, umaskFor } from '../image';
import type { DirNode, FileNode, Host } from '../playground';
import type { Call, Cmd } from '../shell/run';
import { COLUMNS } from '../term';
import { allowed, primaryGroup, R, W } from '../users';
import type { LongOpts } from './getopt';
import { getopt, quote } from './getopt';

/**
 * coreutils quotes names in its messages for the shell: 'name', or "it's" when that needs no
 * escapes inside. mkdir's errors use quote().
 */
export const shq = (s: string): string =>
  s.includes("'") && /^[\w%+,./:@\]{}#~' -]+$/.test(s) ? `"${s}"` : `'${s.replace(/'/g, "'\\''")}'`;

/** Parses options; on a bad one prints coreutils' two lines and returns the exit status. */
export function opts(
  c: Call,
  prog: string,
  short: string,
  long: LongOpts,
  status = 1,
):
  | {
      has: (k: string) => boolean;
      val: (k: string) => string | undefined;
      all: (k: string) => string[];
      /** The options in the order typed. */
      list: [string, string | undefined][];
      args: string[];
    }
  | number {
  const p = getopt(prog, c.argv.slice(1), short, long, false);
  const meta = c.argv.slice(1).find((a) => a === '--help' || a === '--version');
  if (meta) {
    c.info(`(${prog} ${meta} isn't simulated yet)`);
    return 1;
  }
  if ('error' in p) {
    c.err(`${p.error}Try '${prog} --help' for more information.\n`);
    return status;
  }
  return {
    has: (k) => p.opts.some(([o]) => o === k),
    val: (k) => [...p.opts].reverse().find(([o]) => o === k)?.[1],
    all: (k) => p.opts.filter(([o]) => o === k).map(([, v]) => v ?? ''),
    list: p.opts,
    args: p.operands,
  };
}

/** One dim line for a real option the lab doesn't act out. */
export function unsupported(c: Call, prog: string, flags: string[]): number | null {
  const used = c.argv.slice(1).filter((a) => flags.some((f) => a === f || a.startsWith(f + '=')));
  if (!used.length) return null;
  c.info(`(${prog} ${used.join(' ')} isn't simulated yet)`);
  return 1;
}

const now = () => fileNow();
export const mtime = (n: FileNode | DirNode) => n.mtime ?? IMAGE_BUILT;

export const mkdir: Cmd = (c) => {
  const o = opts(c, 'mkdir', 'pvm:Z', {
    parents: ['p', 0],
    verbose: ['v', 0],
    mode: ['m', 1],
    context: ['Z', 2],
  });
  if (typeof o === 'number') return o;
  if (!o.args.length) {
    c.err("mkdir: missing operand\nTry 'mkdir --help' for more information.\n");
    return 1;
  }
  const modeArg = o.val('m');
  if (modeArg !== undefined && !/^[0-7]{1,4}$/.test(modeArg)) {
    c.err(`mkdir: invalid mode ${quote(modeArg)}\n`);
    return 1;
  }
  const host = c.s.host;
  let status = 0;
  for (const arg of o.args) {
    // With -p, each directory on the way too, named as far as it was typed.
    const steps =
      o.has('p') && arg
        ? [...arg.matchAll(/[^/]+/g)].map((m) => arg.slice(0, m.index + m[0].length))
        : [arg];
    for (const [k, shown] of steps.entries()) {
      const last = k === steps.length - 1;
      const step = newDirPath(resolvePath(host, shown));
      const st = stat(host, step, c.user, o.has('p'));
      if (typeof st !== 'string') {
        if (st.dir && o.has('p')) continue;
        const why = last ? 'File exists' : 'Not a directory';
        c.err(`mkdir: cannot create directory ${quote(shown)}: ${why}\n`);
        status = 1;
        break;
      }
      if (st !== 'No such file or directory') {
        c.err(`mkdir: cannot create directory ${quote(shown)}: ${st}\n`);
        status = 1;
        break;
      }
      const parent = parentOf(step);
      const pst = step ? stat(host, parent, c.user, true) : st;
      if (typeof pst === 'string' || !pst.dir) {
        const why = typeof pst === 'string' ? pst : 'Not a directory';
        c.err(`mkdir: cannot create directory ${quote(shown)}: ${why}\n`);
        status = 1;
        break;
      }
      if (!canChange(host, parent, c.user)) {
        c.err(`mkdir: cannot create directory ${quote(shown)}: Permission denied\n`);
        status = 1;
        break;
      }
      const mode = last && modeArg ? parseInt(modeArg, 8) : 0o777 & ~umaskFor(c.user);
      host.fs.dirs[step] = { owner: c.user, group: primaryGroup(host, c.user), mode, mtime: now() };
      const ctx = newContext(step, parent, pst.node as DirNode);
      if (ctx) host.fs.dirs[step]!.context = ctx;
      touchDir(host, parent);
      if (o.has('v')) c.out(`mkdir: created directory ${shq(shown)}\n`);
    }
  }
  return status;
};

export const rmdir: Cmd = (c) => {
  const o = opts(c, 'rmdir', 'pv', {
    parents: ['p', 0],
    verbose: ['v', 0],
    'ignore-fail-on-non-empty': ['I', 0],
  });
  if (typeof o === 'number') return o;
  if (!o.args.length) {
    c.err("rmdir: missing operand\nTry 'rmdir --help' for more information.\n");
    return 1;
  }
  const host = c.s.host;
  let status = 0;
  for (const arg of o.args) {
    // With -p, the parents named in the argument go too, innermost first.
    const steps = [arg];
    if (o.has('p'))
      for (let a = arg.replace(/\/+$/, ''); a.includes('/');)
        steps.push((a = a.slice(0, a.lastIndexOf('/'))));
    for (const step of steps.filter(Boolean)) {
      const path = resolvePath(host, step);
      const st = stat(host, path, c.user);
      let why: string | null = null;
      if (typeof st === 'string') why = st;
      else if (!st.dir) why = 'Not a directory';
      else if (children(host, path).length) why = o.has('I') ? '' : 'Directory not empty';
      else if (
        !canChange(host, parentOf(path), c.user) ||
        stickyBlocks(host, parentOf(path), st.node.owner, c.user)
      ) {
        why = 'Permission denied';
      }
      if (why !== null) {
        if (why) {
          c.err(`rmdir: failed to remove ${shq(step)}: ${why}\n`);
          status = 1;
        }
        break;
      }
      if (o.has('v')) c.out(`rmdir: removing directory, ${shq(step)}\n`);
      delete host.fs.dirs[path];
      touchDir(host, parentOf(path));
    }
  }
  return status;
};

export const touch: Cmd = (c) => {
  const o = opts(c, 'touch', 'acmd:r:t:h', {
    'no-create': ['c', 0],
    date: ['d', 1],
    reference: ['r', 1],
  });
  if (typeof o === 'number') return o;
  const skip = unsupported(c, 'touch', ['-d', '--date', '-r', '--reference', '-t']);
  if (skip !== null) return skip;
  if (!o.args.length) {
    c.err("touch: missing file operand\nTry 'touch --help' for more information.\n");
    return 1;
  }
  const host = c.s.host;
  let status = 0;
  for (const arg of o.args) {
    const path = resolvePath(host, arg);
    const st = stat(host, path, c.user, true);
    if (typeof st !== 'string') {
      // Changing the time needs write permission, or owning the file.
      if (c.user !== 'root' && st.node.owner !== c.user && !allowed(host, st.node, c.user, W)) {
        c.err(`touch: cannot touch ${shq(arg)}: Permission denied\n`);
        status = 1;
        continue;
      }
      st.node.mtime = now();
      continue;
    }
    if (o.has('c')) continue;
    if (st === 'No such file or directory' && path.endsWith('/')) {
      c.err(`touch: setting times of ${shq(arg)}: ${st}\n`);
      status = 1;
      continue;
    }
    const e =
      typeof st === 'string' && st !== 'No such file or directory' ? st : create(c, path, '');
    if (e) {
      c.err(`touch: cannot touch ${shq(arg)}: ${e}\n`);
      status = 1;
    }
  }
  return status;
};

/** Creates a regular file as the caller; returns the error open(O_CREAT) would give, or null. */
export function create(c: Call, path: string, content: string, mode = 0o666): string | null {
  const host = c.s.host;
  if (!path) return 'No such file or directory';
  if (path.endsWith('/')) return 'Not a directory';
  const parent = parentOf(path);
  const pst = stat(host, parent, c.user, true);
  if (typeof pst === 'string') return pst;
  if (!pst.dir) return 'Not a directory';
  const fixed = kernelOnly(path);
  if (fixed) return fixed;
  if (!canChange(host, parent, c.user)) return 'Permission denied';
  host.fs.files[path] = {
    content,
    owner: c.user,
    group: primaryGroup(host, c.user),
    mode: mode & ~umaskFor(c.user),
    mtime: now(),
  };
  const ctx = newContext(path, parent, pst.node as DirNode);
  if (ctx) host.fs.files[path]!.context = ctx;
  touchDir(host, parent);
  return null;
}

const LS_LONG: LongOpts = {
  all: ['a', 0],
  'almost-all': ['A', 0],
  directory: ['d', 0],
  'human-readable': ['h', 0],
  context: ['Z', 0],
  reverse: ['r', 0],
  recursive: ['R', 0],
  inode: ['i', 0],
  classify: ['F', 0],
  color: ['C0', 2],
  'full-time': ['F1', 0],
  'time-style': ['T1', 1],
  'group-directories-first': ['G1', 0],
  si: ['S1', 0],
  'numeric-uid-gid': ['n', 0],
};

/** Directories the lab holds completely; elsewhere it has only the files the lessons use. */
const COMPLETE =
  /^\/(home(\/|$)|tmp(\/|$)|var\/tmp|var\/lib\/mongo|var\/log\/mongodb|etc\/yum\.repos\.d)/;

const longName = (k: string) => Object.keys(LS_LONG).find((n) => LS_LONG[n]![0] === k) ?? k;

interface Entry {
  name: string;
  path: string;
  node: FileNode | DirNode;
  dir: boolean;
}

export const ls: Cmd = (c) => {
  const o = opts(c, 'ls', 'aAdhZrRtS1lCxiFnsgGoucUXv', LS_LONG, 2);
  if (typeof o === 'number') return o;
  const notYet = [
    'R',
    'i',
    'F',
    'n',
    's',
    'g',
    'G',
    'o',
    'u',
    'c',
    'U',
    'X',
    'v',
    'x',
    'F1',
    'T1',
    'G1',
    'S1',
  ];
  const used = notYet.filter((k) => o.has(k));
  if (used.length) {
    c.info(
      `(ls ${used.map((k) => (k.length > 1 ? '--' + longName(k) : '-' + k)).join(' ')} isn't simulated yet)`,
    );
    return 1;
  }
  const host = c.s.host;
  const long = o.has('l');
  const flags: LsFlags = {
    all: o.has('a'),
    almost: o.has('A'),
    long,
    human: o.has('h'),
    context: o.has('Z'),
    reverse: o.has('r'),
    byTime: o.has('t'),
    bySize: o.has('S'),
    one: o.has('1') || (!c.tty && !o.has('C')),
    tty: c.tty,
    now: c.s.playground.start + c.s.playground.clock,
  };
  const args = o.args.length ? o.args : ['.'];
  const files: Entry[] = [];
  const dirs: Entry[] = [];
  let status = 0;
  for (const arg of args) {
    const path = resolvePath(host, arg);
    const st = stat(host, path, c.user, !long && !o.has('d'));
    if (typeof st === 'string') {
      c.err(`ls: cannot access ${shq(arg)}: ${st}\n`);
      status = 2;
      continue;
    }
    const e = { name: arg, path, node: st.node, dir: st.dir };
    if (st.dir && !o.has('d')) dirs.push({ ...e, path: resolvePath(host, arg, true) });
    else files.push(e);
  }
  const out: string[] = [];
  if (files.length) out.push(...render(host, sortEntries(files, flags), flags, false));
  const headers = files.length > 0 || dirs.length > 1 || status !== 0;
  let partial = false;
  for (const d of sortEntries(dirs, flags)) {
    if (!allowed(host, d.node, c.user, R)) {
      c.out(out.join(''));
      out.length = 0;
      c.err(`ls: cannot open directory ${shq(d.name)}: Permission denied\n`);
      status = 2;
      continue;
    }
    if (out.length) out.push('\n');
    if (headers) out.push(`${c.tty ? quoteIfNeeded(d.name) : d.name}:\n`);
    const entries: Entry[] = children(host, d.path)
      .filter((n) => flags.all || flags.almost || !n.startsWith('.'))
      .map((n) => {
        const p = `${d.path === '/' ? '' : d.path}/${n}`;
        const dir = p in host.fs.dirs;
        return { name: n, path: p, node: dir ? host.fs.dirs[p]! : host.fs.files[p]!, dir };
      });
    if (flags.all) {
      entries.push({ name: '.', path: d.path, node: d.node, dir: true });
      const up = parentOf(d.path);
      entries.push({ name: '..', path: up, node: host.fs.dirs[up]!, dir: true });
    }
    out.push(...render(host, sortEntries(entries, flags), flags, true));
    partial ||= !COMPLETE.test(d.path);
  }
  c.out(out.join(''));
  if (partial && c.tty)
    c.info('(the lab keeps only the files its lessons use; a real server has more here)');
  return status;
};

interface LsFlags {
  all: boolean;
  almost: boolean;
  long: boolean;
  human: boolean;
  context: boolean;
  reverse: boolean;
  byTime: boolean;
  bySize: boolean;
  one: boolean;
  /** The output is a terminal's: names are quoted. */
  tty: boolean;
  now: number;
}

function sortEntries(entries: Entry[], f: LsFlags): Entry[] {
  const sorted = [...entries].sort((a, b) => {
    if (f.byTime && mtime(a.node) !== mtime(b.node)) return mtime(b.node) - mtime(a.node);
    if (f.bySize && size(a) !== size(b)) return size(b) - size(a);
    return collate(a.name, b.name);
  });
  return f.reverse ? sorted.reverse() : sorted;
}

function size(e: Entry): number {
  // Kernel files: /proc's show 0 bytes, sysfs's a page.
  if (!e.dir && e.path.startsWith('/proc/')) return 0;
  if (!e.dir && e.path.startsWith('/sys/')) return 4096;
  if (!e.dir) {
    const f = e.node as FileNode;
    if (f.link !== undefined) return f.link.length;
    return f.size ?? byteLength(f.content);
  }
  return 0;
}

/**
 * A directory's size on XFS, the image's file system: a small one keeps its entries in the inode
 * (6 bytes plus 8 and the name's length for each, up to 336), a bigger one takes 4 KiB blocks.
 */
function dirSize(host: Host, path: string): number {
  const names = children(host, path);
  const inline = names.reduce((n, name) => n + 8 + name.length, 6);
  if (inline <= 336) return inline;
  const bytes = names.reduce((n, name) => n + ((name.length + 19) & ~7), 96);
  return 4096 * Math.ceil(bytes / 4096);
}

/** 1 KiB blocks used: whole 4 KiB XFS blocks. */
function blocks(host: Host, e: Entry): number {
  if (e.dir) return dirSize(host, e.path) > 336 ? dirSize(host, e.path) / 1024 : 0;
  const f = e.node as FileNode;
  if (f.link !== undefined || /^\/(proc|sys)\//.test(e.path)) return 0;
  return Math.ceil(size(e) / 4096) * 4;
}

function nlink(host: Host, e: Entry): number {
  if (!e.dir) return 1;
  return (
    2 +
    children(host, e.path).filter((n) => `${e.path === '/' ? '' : e.path}/${n}` in host.fs.dirs)
      .length
  );
}

/** ls -h and df -h: powers of 1024, rounded up, one decimal below 10. */
export function human(n: number): string {
  if (n < 1024) return String(n);
  const units = 'KMGTPE';
  let v = n;
  let k = -1;
  do {
    v /= 1024;
    k++;
  } while (v >= 1024 && k < units.length - 1);
  if (v < 10) {
    const r = Math.ceil(v * 10) / 10;
    if (r < 10) return `${r.toFixed(1)}${units[k]}`;
    v = r;
  }
  const r = Math.ceil(v);
  if (r >= 1024 && k < units.length - 1) return `1.0${units[k + 1]}`;
  return `${r}${units[k]}`;
}

/** rwxr-xr-x, as ls -l and mv's question show a mode. */
export function permissions(m: number): string {
  const bit = (b: number, ch: string) => (m & b ? ch : '-');
  const x = (b: number, special: number, set: string, unset: string) =>
    m & special ? (m & b ? set : unset) : bit(b, 'x');
  return (
    bit(0o400, 'r') +
    bit(0o200, 'w') +
    x(0o100, 0o4000, 's', 'S') +
    bit(0o40, 'r') +
    bit(0o20, 'w') +
    x(0o10, 0o2000, 's', 'S') +
    bit(0o4, 'r') +
    bit(0o2, 'w') +
    x(0o1, 0o1000, 't', 'T')
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `Dec 20 15:36` within six months of now, else `Feb 15  2024`. */
export function lsDate(t: number, now: number): string {
  const d = new Date(t * 1000);
  const day = `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2)}`;
  if (t > now - 15778476 && t <= now) {
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mm = String(d.getUTCMinutes()).padStart(2, '0');
    return `${day} ${hh}:${mm}`;
  }
  return `${day}  ${d.getUTCFullYear()}`;
}

const PLAIN = /^[\p{L}\p{N}_%+,./:@\]-][\p{L}\p{N}_%+,./:@\]{}#~-]*$/u;
/** A name as cat and wc show it in a message: quoted only if the shell would need it. */
export const quoteIfNeeded = (n: string): string => (PLAIN.test(n) ? n : shq(n));

/**
 * Names as ls shows them on a terminal: quoted for the shell if they need it. In a long listing
 * or in columns, the others then move over by one, so that the names line up.
 */
function lsNames(names: string[], f: LsFlags): string[] {
  const plain = (n: string) => !f.tty || PLAIN.test(n);
  const shift = (f.long || !f.one) && !names.every(plain);
  return names.map((n) => (plain(n) ? (shift ? ` ${n}` : n) : shq(n)));
}

function render(host: Host, entries: Entry[], f: LsFlags, inDir: boolean): string[] {
  const shown = lsNames(
    entries.map((e) => e.name),
    f,
  );
  if (f.long) {
    const rows = entries.map((e, k) => {
      const node = e.node as FileNode;
      const sz = e.dir ? dirSize(host, e.path) : size(e);
      return {
        mode: `${e.dir ? 'd' : node.link !== undefined ? 'l' : '-'}${permissions(node.mode)}.`,
        links: String(nlink(host, e)),
        owner: e.node.owner,
        group: e.node.group,
        ctx: contextOf(e.path, e.node),
        size: f.human ? human(sz) : String(sz),
        date: lsDate(mtime(e.node), f.now),
        name: shown[k]! + (node.link !== undefined ? ` -> ${node.link}` : ''),
      };
    });
    const w = (k: 'links' | 'owner' | 'group' | 'ctx' | 'size') =>
      Math.max(0, ...rows.map((r) => r[k].length));
    const out: string[] = [];
    if (inDir) {
      const total = entries.reduce((n, e) => n + blocks(host, e), 0);
      out.push(`total ${f.human ? human(total * 1024) : total}\n`);
    }
    for (const r of rows) {
      const ctx = f.context ? ` ${r.ctx.padEnd(w('ctx'))}` : '';
      out.push(
        `${r.mode} ${r.links.padStart(w('links'))} ${r.owner.padEnd(w('owner'))} ` +
          `${r.group.padEnd(w('group'))}${ctx} ${r.size.padStart(w('size'))} ${r.date} ${r.name}\n`,
      );
    }
    return out;
  }
  const names = entries.map(
    (e, k) => (f.context ? `${contextOf(e.path, e.node)} ` : '') + shown[k]!,
  );
  if (f.one) return names.map((n) => n + '\n');
  return columns(names);
}

/** GNU ls's many-per-line layout: as many columns as fit in 80, filled top to bottom, tabs of 8. */
export function columns(names: string[]): string[] {
  const n = names.length;
  if (!n) return [];
  const maxCols = Math.min(Math.max(1, Math.floor(COLUMNS / 3)), n);
  const info = Array.from({ length: maxCols }, (_, i) => ({
    valid: true,
    lineLen: (i + 1) * 3,
    arr: Array<number>(i + 1).fill(3),
  }));
  names.forEach((name, k) => {
    for (let i = 0; i < maxCols; i++) {
      const ci = info[i]!;
      if (!ci.valid) continue;
      const idx = Math.floor(k / Math.floor((n + i) / (i + 1)));
      const real = name.length + (idx === i ? 0 : 2);
      if (ci.arr[idx]! < real) {
        ci.lineLen += real - ci.arr[idx]!;
        ci.arr[idx] = real;
        ci.valid = ci.lineLen < COLUMNS;
      }
    }
  });
  let cols = maxCols;
  while (cols > 1 && !info[cols - 1]!.valid) cols--;
  const widths = info[cols - 1]!.arr;
  const rows = Math.ceil(n / cols);
  const out: string[] = [];
  for (let row = 0; row < rows; row++) {
    let line = '';
    let pos = 0;
    let col = 0;
    for (let k = row; k < n; k += rows) {
      const name = names[k]!;
      line += name;
      const width = widths[col++]!;
      if (k + rows >= n) break;
      let from = pos + name.length;
      const to = pos + width;
      while (from < to) {
        if (Math.floor(to / 8) > Math.floor((from + 1) / 8)) {
          line += '\t';
          from += 8 - (from % 8);
        } else {
          line += ' ';
          from++;
        }
      }
      pos += width;
    }
    out.push(line + '\n');
  }
  return out;
}
