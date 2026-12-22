import { collate } from '../collate';
import { contextOf, newContext } from '../contexts';
import type { Node } from '../fs';
import {
  byteLength,
  canChange,
  children,
  fileNow,
  parentOf,
  readFile,
  resolvePath,
  stat,
  stickyBlocks,
  touchDir,
} from '../fs';
import { IMAGE_BUILT, umaskFor } from '../image';
import type { Ask, DirNode, FileNode, Host } from '../playground';
import type { Call, Cmd } from '../shell/run';
import { COLUMNS } from '../term';
import { allowed, primaryGroup, R, W } from '../users';
import type { LongOpts } from './getopt';
import { getopt, quote } from './getopt';

/** coreutils quotes names in its messages for the shell: 'name'. mkdir uses quote() instead. */
export const shq = (s: string): string =>
  /^[A-Za-z0-9._@%+=:,/-]+$/.test(s) ? `'${s}'` : `'${s.replace(/'/g, "'\\''")}'`;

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
      args: string[];
    }
  | number {
  const p = getopt(prog, c.argv.slice(1), short, long, false);
  if ('error' in p) {
    c.err(`${p.error}Try '${prog} --help' for more information.\n`);
    return status;
  }
  return {
    has: (k) => p.opts.some(([o]) => o === k),
    val: (k) => [...p.opts].reverse().find(([o]) => o === k)?.[1],
    all: (k) => p.opts.filter(([o]) => o === k).map(([, v]) => v ?? ''),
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
const mtime = (n: FileNode | DirNode) => n.mtime ?? IMAGE_BUILT;

// ---------------------------------------------------------------------------------------------
// mkdir, touch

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
    const path = resolvePath(host, arg);
    const steps = o.has('p') ? ancestors(path) : [path];
    for (const step of steps) {
      const last = step === path;
      const shown = last ? arg : step;
      const st = stat(host, step, c.user);
      if (typeof st !== 'string') {
        if (st.dir && o.has('p')) continue;
        c.err(`mkdir: cannot create directory ${quote(shown)}: File exists\n`);
        status = 1;
        break;
      }
      if (st !== 'No such file or directory') {
        c.err(`mkdir: cannot create directory ${quote(shown)}: ${st}\n`);
        status = 1;
        break;
      }
      const parent = parentOf(step);
      const pst = stat(host, parent, c.user, true);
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

function ancestors(path: string): string[] {
  const parts = path.split('/').filter(Boolean);
  return parts.map((_, k) => '/' + parts.slice(0, k + 1).join('/'));
}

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
    const e = create(c, path, '');
    if (e) {
      c.err(`touch: cannot touch ${shq(arg)}: ${e}\n`);
      status = 1;
    }
  }
  return status;
};

/** Creates a regular file as the caller; returns the error open(O_CREAT) would give, or null. */
function create(c: Call, path: string, content: string, mode = 0o666): string | null {
  const host = c.s.host;
  const parent = parentOf(path);
  const pst = stat(host, parent, c.user, true);
  if (typeof pst === 'string') return pst;
  if (!pst.dir) return 'Not a directory';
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

// ---------------------------------------------------------------------------------------------
// rm

export const rm: Cmd = (c) => {
  const o = opts(c, 'rm', 'dfiIrRv', {
    dir: ['d', 0],
    force: ['f', 0],
    interactive: ['i', 2],
    recursive: ['r', 0],
    verbose: ['v', 0],
    'no-preserve-root': ['N', 0],
    'preserve-root': ['P', 2],
  });
  if (typeof o === 'number') return o;
  const force = o.has('f');
  const recursive = o.has('r') || o.has('R');
  if (!o.args.length) {
    if (force) return 0;
    c.err("rm: missing operand\nTry 'rm --help' for more information.\n");
    return 1;
  }
  return rmOperands(
    c,
    o.args,
    { recursive, force, verbose: o.has('v'), dir: o.has('d') },
    0,
    false,
  );
};

interface RmFlags {
  recursive: boolean;
  force: boolean;
  verbose: boolean;
  dir: boolean;
  interactive?: boolean;
}

/**
 * rm's operands in turn. On a terminal, a file the user can't write is asked about first, as
 * coreutils does without -f; the question stops here and answerRm() carries on.
 */
function rmOperands(
  c: Call,
  args: string[],
  f: RmFlags,
  status: number,
  confirmed: boolean,
): number {
  const host = c.s.host;
  for (const [k, arg] of args.entries()) {
    const path = resolvePath(host, arg);
    if (path === '/' && f.recursive) {
      c.err(
        "rm: it is dangerous to operate recursively on '/'\n" +
          'rm: use --no-preserve-root to override this failsafe\n',
      );
      status = 1;
      continue;
    }
    if (/(^|\/)\.\.?$/.test(arg)) {
      c.err(`rm: refusing to remove '.' or '..' directory: skipping ${shq(arg)}\n`);
      status = 1;
      continue;
    }
    const st = stat(host, path, c.user);
    if (typeof st === 'string') {
      if (!(f.force && st === 'No such file or directory')) {
        c.err(`rm: cannot remove ${shq(arg)}: ${st}\n`);
        status = 1;
      }
      continue;
    }
    if (st.dir && !f.recursive && !f.dir) {
      c.err(`rm: cannot remove ${shq(arg)}: Is a directory\n`);
      status = 1;
      continue;
    }
    const file = st.node as FileNode;
    // -i asks about every file; without -f, a terminal also gets asked about write-protected ones.
    const prot = c.tty && !allowed(host, file, c.user, W);
    const ask =
      !(confirmed && k === 0) &&
      !f.force &&
      !st.dir &&
      file.link === undefined &&
      (f.interactive || prot);
    if (ask) {
      const empty = !file.size && file.content === '';
      c.ctl.ask = {
        ask: { kind: 'rm', operands: args.slice(k), ...f, status },
        prompt: `rm: remove ${prot ? 'write-protected ' : ''}regular ${empty ? 'empty ' : ''}file ${shq(arg)}? `,
      };
      return status;
    }
    if (!remove(c, path, arg, st, f.recursive, f.verbose)) status = 1;
  }
  return status;
}

/** The answer to rm's question: y removes the file (if the directory allows), anything else skips it. */
export function answerRm(c: Call, ask: Extract<Ask, { kind: 'rm' }>, input: string): number {
  const f = {
    recursive: ask.recursive,
    force: false,
    verbose: ask.verbose,
    dir: ask.dir,
    interactive: ask.interactive,
  };
  if (/^[yY]/.test(input.trim())) return rmOperands(c, ask.operands, f, ask.status, true);
  return rmOperands(c, ask.operands.slice(1), f, ask.status, false);
}

/** Removes one operand, a directory's contents first. Returns whether it all went. */
function remove(
  c: Call,
  path: string,
  shown: string,
  st: Node,
  deep: boolean,
  v: boolean,
): boolean {
  const host = c.s.host;
  let ok = true;
  if (st.dir && deep) {
    if (!allowed(host, st.node, c.user, R)) {
      c.err(`rm: cannot remove ${shq(shown)}: Permission denied\n`);
      return false;
    }
    for (const name of children(host, path).sort(collate)) {
      const child = `${path === '/' ? '' : path}/${name}`;
      const cst = stat(host, child, c.user);
      if (typeof cst === 'string') continue;
      ok = remove(c, child, `${shown.replace(/\/$/, '')}/${name}`, cst, deep, v) && ok;
    }
    if (!ok) return false;
    if (children(host, path).length) return false;
  } else if (st.dir && children(host, path).length) {
    c.err(`rm: cannot remove ${shq(shown)}: Directory not empty\n`);
    return false;
  }
  const parent = parentOf(path);
  if (!canChange(host, parent, c.user) || stickyBlocks(host, parent, st.node.owner, c.user)) {
    c.err(`rm: cannot remove ${shq(shown)}: Permission denied\n`);
    return false;
  }
  if (st.dir) delete host.fs.dirs[path];
  else delete host.fs.files[path];
  touchDir(host, parent);
  if (v) c.out(`removed ${st.dir ? 'directory ' : ''}${shq(shown)}\n`);
  return true;
}

// ---------------------------------------------------------------------------------------------
// cp, mv

export const cp: Cmd = (c) => copyOrMove(c, 'cp');
export const mv: Cmd = (c) => copyOrMove(c, 'mv');

function copyOrMove(c: Call, prog: 'cp' | 'mv'): number {
  const o =
    prog === 'cp'
      ? opts(c, 'cp', 'afinprRuvLPdHT', {
          archive: ['a', 0],
          force: ['f', 0],
          interactive: ['i', 0],
          'no-clobber': ['n', 0],
          preserve: ['p', 2],
          recursive: ['r', 0],
          update: ['u', 2],
          verbose: ['v', 0],
          'no-target-directory': ['T', 0],
        })
      : opts(c, 'mv', 'finuvT', {
          force: ['f', 0],
          interactive: ['i', 0],
          'no-clobber': ['n', 0],
          update: ['u', 2],
          verbose: ['v', 0],
          'no-target-directory': ['T', 0],
        });
  if (typeof o === 'number') return o;
  const args = o.args;
  if (!args.length) {
    c.err(`${prog}: missing file operand\nTry '${prog} --help' for more information.\n`);
    return 1;
  }
  if (args.length === 1) {
    c.err(
      `${prog}: missing destination file operand after ${shq(args[0]!)}\n` +
        `Try '${prog} --help' for more information.\n`,
    );
    return 1;
  }
  const host = c.s.host;
  const destArg = args[args.length - 1]!;
  const dest = resolvePath(host, destArg);
  const dst = stat(host, dest, c.user, true);
  const intoDir = typeof dst !== 'string' && dst.dir && !o.has('T');
  if (args.length > 2 && !intoDir) {
    c.err(
      typeof dst === 'string'
        ? `${prog}: target ${shq(destArg)}: ${dst}\n`
        : `${prog}: target ${shq(destArg)} is not a directory\n`,
    );
    return 1;
  }
  const flags = {
    recursive: o.has('r') || o.has('R') || o.has('a'),
    preserve: o.has('p') || o.has('a'),
    verbose: o.has('v'),
    noClobber: o.has('n'),
  };
  let status = 0;
  for (const arg of args.slice(0, -1)) {
    const src = resolvePath(host, arg);
    const name = src.split('/').pop() || '/';
    const to = intoDir ? `${dest === '/' ? '' : dest}/${name}` : dest;
    const toShown = intoDir ? `${destArg.replace(/\/$/, '')}/${name}` : destArg;
    const ok =
      prog === 'cp' ? copy(c, src, arg, to, toShown, flags) : move(c, src, arg, to, toShown);
    if (!ok) status = 1;
    else if (flags.verbose) {
      c.out(`${prog === 'mv' ? 'renamed ' : ''}${shq(arg)} -> ${shq(toShown)}\n`);
    }
  }
  return status;
}

interface CopyFlags {
  recursive: boolean;
  preserve: boolean;
  verbose: boolean;
  noClobber: boolean;
}

function copy(
  c: Call,
  src: string,
  shown: string,
  to: string,
  toShown: string,
  f: CopyFlags,
): boolean {
  const host = c.s.host;
  const st = stat(host, src, c.user, true);
  if (typeof st === 'string') {
    c.err(`cp: cannot stat ${shq(shown)}: ${st}\n`);
    return false;
  }
  if (src === to) {
    c.err(`cp: ${shq(shown)} and ${shq(toShown)} are the same file\n`);
    return false;
  }
  const dst = stat(host, to, c.user, true);
  if (st.dir) {
    if (!f.recursive) {
      c.err(`cp: -r not specified; omitting directory ${shq(shown)}\n`);
      return false;
    }
    if (to.startsWith(src + '/')) {
      // cp makes the new directory before it notices, so an empty one is left there.
      const parent = parentOf(to);
      if (typeof dst === 'string' && canChange(host, parent, c.user)) {
        host.fs.dirs[to] = { ...(st.node as DirNode), owner: c.user, mtime: now() };
        delete host.fs.dirs[to]!.context;
        touchDir(host, parent);
      }
      c.err(`cp: cannot copy a directory, ${shq(shown)}, into itself, ${shq(toShown)}\n`);
      return false;
    }
    if (!allowed(host, st.node, c.user, R)) {
      c.err(`cp: cannot access ${shq(shown)}: Permission denied\n`);
      return false;
    }
    if (typeof dst !== 'string' && !dst.dir) {
      c.err(`cp: cannot overwrite non-directory ${shq(toShown)} with directory ${shq(shown)}\n`);
      return false;
    }
    if (typeof dst === 'string') {
      const parent = parentOf(to);
      const pst = stat(host, parent, c.user, true);
      if (typeof pst === 'string' || !pst.dir || !canChange(host, parent, c.user)) {
        const why =
          typeof pst === 'string' ? pst : !pst.dir ? 'Not a directory' : 'Permission denied';
        c.err(`cp: cannot create directory ${shq(toShown)}: ${why}\n`);
        return false;
      }
      const node = st.node as DirNode;
      host.fs.dirs[to] = {
        owner: f.preserve && c.user === 'root' ? node.owner : c.user,
        group: f.preserve && c.user === 'root' ? node.group : primaryGroup(host, c.user),
        mode: f.preserve ? node.mode : node.mode & ~umaskFor(c.user),
        mtime: now(),
      };
      const ctx = newContext(to, parent, pst.node as DirNode);
      if (ctx) host.fs.dirs[to]!.context = ctx;
      touchDir(host, parent);
    }
    let ok = true;
    for (const name of children(host, src).sort(collate)) {
      ok =
        copy(
          c,
          `${src}/${name}`,
          `${shown.replace(/\/$/, '')}/${name}`,
          `${to}/${name}`,
          `${toShown}/${name}`,
          f,
        ) && ok;
    }
    if (f.preserve) host.fs.dirs[to]!.mtime = mtime(st.node);
    return ok;
  }
  const r = readFile(host, src, c.user);
  if ('error' in r) {
    c.err(`cp: cannot open ${shq(shown)} for reading: ${r.error}\n`);
    return false;
  }
  const node = st.node as FileNode;
  if (typeof dst !== 'string') {
    if (dst.dir) {
      c.err(`cp: cannot overwrite directory ${shq(toShown)} with non-directory\n`);
      return false;
    }
    if (f.noClobber) return true;
    if (!allowed(host, dst.node, c.user, W)) {
      c.err(`cp: cannot create regular file ${shq(toShown)}: Permission denied\n`);
      return false;
    }
    const out = dst.node as FileNode;
    out.content = r.content;
    out.size = node.size;
    out.mtime = f.preserve ? mtime(node) : now();
    if (f.preserve) out.mode = node.mode;
    return true;
  }
  const e = create(c, to, r.content, node.mode);
  if (e) {
    c.err(`cp: cannot create regular file ${shq(toShown)}: ${e}\n`);
    return false;
  }
  const out = host.fs.files[to]!;
  if (node.size !== undefined) out.size = node.size;
  if (f.preserve) {
    out.mode = node.mode;
    out.mtime = mtime(node);
    if (c.user === 'root') {
      out.owner = node.owner;
      out.group = node.group;
    }
  }
  return true;
}

function move(c: Call, src: string, shown: string, to: string, toShown: string): boolean {
  const host = c.s.host;
  const st = stat(host, src, c.user);
  if (typeof st === 'string') {
    c.err(`mv: cannot stat ${shq(shown)}: ${st}\n`);
    return false;
  }
  if (src === to) {
    c.err(`mv: ${shq(shown)} and ${shq(toShown)} are the same file\n`);
    return false;
  }
  if (st.dir && (to + '/').startsWith(src + '/')) {
    c.err(`mv: cannot move ${shq(shown)} to a subdirectory of itself, ${shq(toShown)}\n`);
    return false;
  }
  const dst = stat(host, to, c.user);
  if (typeof dst !== 'string') {
    if (dst.dir && !st.dir) {
      c.err(`mv: cannot overwrite directory ${shq(toShown)} with non-directory\n`);
      return false;
    }
    if (!dst.dir && st.dir) {
      c.err(`mv: cannot overwrite non-directory ${shq(toShown)} with directory ${shq(shown)}\n`);
      return false;
    }
    if (dst.dir && children(host, to).length) {
      c.err(`mv: cannot move ${shq(shown)} to ${shq(toShown)}: Directory not empty\n`);
      return false;
    }
  }
  const from = parentOf(src);
  const into = parentOf(to);
  const ist = stat(host, into, c.user, true);
  if (typeof ist === 'string' || !ist.dir) {
    const why = typeof ist === 'string' ? ist : 'Not a directory';
    c.err(`mv: cannot move ${shq(shown)} to ${shq(toShown)}: ${why}\n`);
    return false;
  }
  if (
    !canChange(host, from, c.user) ||
    !canChange(host, into, c.user) ||
    stickyBlocks(host, from, st.node.owner, c.user)
  ) {
    c.err(`mv: cannot move ${shq(shown)} to ${shq(toShown)}: Permission denied\n`);
    return false;
  }
  // A rename keeps the inode, so the file keeps its time and its SELinux context.
  const keep = (n: FileNode | DirNode, path: string) => {
    if (!n.context) n.context = contextOf(path, n);
  };
  if (st.dir) {
    const prefix = src + '/';
    for (const table of [host.fs.dirs, host.fs.files] as Record<string, FileNode | DirNode>[]) {
      for (const p of Object.keys(table)) {
        if (p !== src && !p.startsWith(prefix)) continue;
        const n = table[p]!;
        keep(n, p);
        delete table[p];
        table[to + p.slice(src.length)] = n;
      }
    }
  } else {
    const n = host.fs.files[src]!;
    keep(n, src);
    delete host.fs.files[src];
    host.fs.files[to] = n;
  }
  for (const table of [host.fs.dirs, host.fs.files] as Record<string, FileNode | DirNode>[]) {
    for (const p of Object.keys(table)) {
      const n = table[p]!;
      if (n.context && n.context === contextOf(p, { ...n, context: undefined })) delete n.context;
    }
  }
  touchDir(host, from);
  touchDir(host, into);
  return true;
}

// ---------------------------------------------------------------------------------------------
// ls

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
    if (st.dir && !o.has('d')) dirs.push(e);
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
    if (headers) out.push(`${d.name}:\n`);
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

/**
 * A directory's size on XFS, the image's file system: a small one keeps its entries in the inode
 * (6 bytes plus 8 and the name's length for each, up to 336), a bigger one takes 4 KiB blocks.
 */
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

function modeString(e: Entry): string {
  const m = e.node.mode;
  const type = e.dir ? 'd' : (e.node as FileNode).link !== undefined ? 'l' : '-';
  const bit = (b: number, ch: string) => (m & b ? ch : '-');
  const x = (b: number, special: number, set: string, unset: string) =>
    m & special ? (m & b ? set : unset) : bit(b, 'x');
  return (
    type +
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

/** A name as ls shows it on a terminal: quoted for the shell if it needs it. */
const lsName = (n: string) =>
  /^[A-Za-z0-9._@%+=:,/~^-]+$/.test(n) ? n : shq(n).replace(/^''$/, "''");

function render(host: Host, entries: Entry[], f: LsFlags, inDir: boolean): string[] {
  if (f.long) {
    const rows = entries.map((e) => {
      const node = e.node as FileNode;
      const sz = e.dir ? dirSize(host, e.path) : size(e);
      return {
        mode: modeString(e) + '.',
        links: String(nlink(host, e)),
        owner: e.node.owner,
        group: e.node.group,
        ctx: contextOf(e.path, e.node),
        size: f.human ? human(sz) : String(sz),
        date: lsDate(mtime(e.node), f.now),
        name: lsName(e.name) + (node.link !== undefined ? ` -> ${node.link}` : ''),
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
    (e) => (f.context ? `${contextOf(e.path, e.node)} ` : '') + lsName(e.name),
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
