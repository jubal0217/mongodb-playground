import { newContext } from './contexts';
import { umaskFor } from './image';
import { writeSetting } from './kernel';
import type { DirNode, FileNode, Host } from './playground';
import { allowed, primaryGroup, R, W, X } from './users';

/** The lab clock, for file times. exec() points it at the playground's clock for each line. */
let clock: () => number = () => 0;
export function setFileClock(now: () => number): void {
  clock = now;
}

/** Files under /proc whose text the kernel makes as they're read (meminfo, uptime, limits). */
let procFiles: (host: Host, path: string) => string | undefined = () => undefined;
export function setProcFiles(read: (host: Host, path: string) => string | undefined): void {
  procFiles = read;
}
export const fileNow = (): number => clock();

/** The kernel follows this many symbolic links in one path, then gives up. */
const MAX_LINKS = 40;

/**
 * The path the kernel ends up at for `path`, seen from the shell's working directory: symbolic
 * links on the way are followed, and `..` leaves the directory a link led to. A link at the very
 * end stays itself, as lstat(2) sees it, unless `path` ends in a slash or `last` is set.
 *
 * Only a directory's name may end in a slash, so a path typed with one keeps it when no directory
 * is there: nothing is found under it, and the errors say why. The empty path stays empty.
 */
export function resolvePath(host: Host, path: string, last = false): string {
  if (!path) return '';
  const full = path.startsWith('/') ? path : `${host.shell.cwd}/${path}`;
  const todo = full.split('/').filter(Boolean);
  const done: string[] = [];
  for (let links = 0; todo.length;) {
    const p = todo.shift()!;
    if (p === '..') done.pop();
    if (p === '.' || p === '..') continue;
    done.push(p);
    const link = host.fs.files['/' + done.join('/')]?.link;
    if (link === undefined || (!todo.length && !last && !full.endsWith('/'))) continue;
    if (++links > MAX_LINKS) return '/' + [...done, ...todo].join('/');
    done.pop();
    if (link.startsWith('/')) done.length = 0;
    todo.unshift(...link.split('/').filter(Boolean));
  }
  const found = '/' + done.join('/');
  return full.endsWith('/') && !isDir(host, found) ? `${found}/` : found;
}

/** A path from resolvePath() for a directory about to be made, where a slash at the end is fine. */
export const newDirPath = (path: string): string => path.replace(/(.)\/$/, '$1');

/**
 * `path` made absolute by its text alone, as bash keeps `$PWD`: `cd /lib` leaves it at /lib,
 * and `..` takes the last name off.
 */
export function logicalPath(host: Host, path: string): string {
  const parts: string[] = [];
  for (const p of (path.startsWith('/') ? path : `${host.shell.cwd}/${path}`).split('/')) {
    if (p === '..') parts.pop();
    else if (p && p !== '.') parts.push(p);
  }
  return '/' + parts.join('/');
}

export function parentOf(path: string): string {
  return path.slice(0, path.lastIndexOf('/')) || '/';
}

export const isDir = (host: Host, path: string): boolean => path in host.fs.dirs;
export const isFile = (host: Host, path: string): boolean => path in host.fs.files;

/** Whether the name itself is a symbolic link, slash at the end or not. */
export const isLink = (host: Host, path: string): boolean =>
  host.fs.files[resolvePath(host, path.replace(/\/+$/, ''))]?.link !== undefined;

export type FsError =
  | 'No such file or directory'
  | 'Is a directory'
  | 'Not a directory'
  | 'Permission denied'
  | 'Too many levels of symbolic links'
  | 'Invalid argument'
  | 'Input/output error';

/**
 * Path lookup: every directory on the way must exist and be searchable. `path` comes from
 * resolvePath(), so a symbolic link still on the way is one it gave up on.
 */
function walk(host: Host, path: string, user: string): FsError | null {
  if (!path) return 'No such file or directory';
  const parts = path.split('/').filter(Boolean);
  let dir = '';
  for (let k = 0; k < parts.length - 1; k++) {
    if (!allowed(host, host.fs.dirs[dir || '/']!, user, X)) return 'Permission denied';
    dir += '/' + parts[k];
    const f = host.fs.files[dir];
    if (f) return f.link === undefined ? 'Not a directory' : 'Too many levels of symbolic links';
    if (!isDir(host, dir)) return 'No such file or directory';
  }
  if (parts.length && !allowed(host, host.fs.dirs[dir || '/']!, user, X))
    return 'Permission denied';
  if (path.endsWith('/') && isFile(host, `${dir}/${parts[parts.length - 1]}`))
    return 'Not a directory';
  return null;
}

/** The error `cd` into `path` gives `user`, or null. */
export function enterDir(host: Host, path: string, user: string): FsError | null {
  const e = walk(host, path, user);
  if (e) return e;
  if (!isDir(host, path)) {
    const f = host.fs.files[path];
    if (!f) return 'No such file or directory';
    return f.link === undefined ? 'Not a directory' : 'Too many levels of symbolic links';
  }
  return allowed(host, host.fs.dirs[path]!, user, X) ? null : 'Permission denied';
}

export function readFile(
  host: Host,
  path: string,
  user: string,
): { content: string } | { error: FsError } {
  if (path === '/dev/null') return { content: '' };
  if (path.startsWith('/proc/')) {
    const text = procFiles(host, path);
    if (text !== undefined) return { content: text };
  }
  const e = walk(host, path, user);
  if (e) return { error: e };
  const d = host.fs.dirs[path];
  if (d) return { error: allowed(host, d, user, R) ? 'Is a directory' : 'Permission denied' };
  const f = host.fs.files[path];
  if (!f) return { error: 'No such file or directory' };
  if (f.link !== undefined) {
    const target = resolvePath(host, path, true);
    if (host.fs.files[target]?.link !== undefined)
      return { error: 'Too many levels of symbolic links' };
    return readFile(host, target, user);
  }
  return allowed(host, f, user, R) ? { content: f.content } : { error: 'Permission denied' };
}

const KERNEL = /^\/(proc|sys)\//;
/** The error for a new file or directory where only the kernel makes them, root included. */
export const kernelOnly = (path: string): FsError | null =>
  path.startsWith('/proc/')
    ? 'No such file or directory'
    : path.startsWith('/sys/')
      ? 'Permission denied'
      : null;

/** Writes or appends as `user`. Returns the error open(2) or write(2) would give, or null. */
export function writeFile(
  host: Host,
  path: string,
  content: string,
  append: boolean,
  user: string,
): FsError | null {
  if (path === '/dev/null') return null;
  if (host.fs.files[path]?.link !== undefined) path = resolvePath(host, path, true);
  const e = walk(host, newDirPath(path), user);
  if (e) return e;
  if (isDir(host, path) || path.endsWith('/')) return 'Is a directory';
  const f = host.fs.files[path];
  if (f?.link !== undefined) return 'Too many levels of symbolic links';
  if (f) {
    if (!allowed(host, f, user, W)) return 'Permission denied';
    if (KERNEL.test(path)) {
      // Opening one with > doesn't empty it: the kernel only sees what is written.
      if (!content) return null;
      const setting = writeSetting(path, content);
      if (setting === null) return 'Input/output error';
      if (setting === 'Invalid argument') return setting;
      f.content = setting;
    } else f.content = append ? f.content + content : content;
    delete f.size;
    f.mtime = fileNow();
    return null;
  }
  if (path.startsWith('/proc/') && procFiles(host, path) !== undefined)
    return user !== 'root' ? 'Permission denied' : content ? 'Input/output error' : null;
  const fixed = kernelOnly(path);
  if (fixed) return fixed;
  if (!allowed(host, host.fs.dirs[parentOf(path)]!, user, W)) return 'Permission denied';
  host.fs.files[path] = {
    content,
    owner: user,
    group: primaryGroup(host, user),
    mode: 0o666 & ~umaskFor(user),
    mtime: fileNow(),
  };
  const ctx = newContext(path, parentOf(path), host.fs.dirs[parentOf(path)]!);
  if (ctx) host.fs.files[path]!.context = ctx;
  touchDir(host, parentOf(path));
  return null;
}

/** A directory's time changes when an entry is added or removed. */
export function touchDir(host: Host, path: string): void {
  const d = host.fs.dirs[path];
  if (d) d.mtime = fileNow();
}

/** The names in a directory, unsorted. */
export function children(host: Host, dir: string): string[] {
  const prefix = dir === '/' ? '/' : dir + '/';
  const out: string[] = [];
  for (const table of [host.fs.dirs, host.fs.files]) {
    for (const p of Object.keys(table)) {
      if (p.startsWith(prefix) && p.length > prefix.length && !p.includes('/', prefix.length)) {
        out.push(p.slice(prefix.length));
      }
    }
  }
  return out;
}

export type Node = { dir: true; node: DirNode } | { dir: false; node: FileNode };

/**
 * lstat(2) as `user`: the node at `path` without following a final symbolic link, or the error.
 * With `follow`, stat(2), which does follow it.
 */
export function stat(host: Host, path: string, user: string, follow = false): Node | FsError {
  if (path === '/') return { dir: true, node: host.fs.dirs['/']! };
  const e = walk(host, path, user);
  if (e) return e;
  const d = host.fs.dirs[path];
  if (d) return { dir: true, node: d };
  const f = host.fs.files[path];
  if (!f) return 'No such file or directory';
  if (follow && f.link !== undefined) {
    const target = resolvePath(host, path, true);
    if (host.fs.files[target]?.link !== undefined) return 'Too many levels of symbolic links';
    return stat(host, target, user);
  }
  return { dir: false, node: f };
}

/** Whether `user` may add or remove entries in directory `dir`: write and search permission. */
export function canChange(host: Host, dir: string, user: string): boolean {
  const d = host.fs.dirs[dir];
  return !!d && allowed(host, d, user, W) && allowed(host, d, user, X);
}

/** The sticky bit (/tmp): only a file's owner, the directory's owner or root may remove it. */
export function stickyBlocks(host: Host, dir: string, owner: string, user: string): boolean {
  const d = host.fs.dirs[dir];
  return !!d && (d.mode & 0o1000) !== 0 && user !== 'root' && user !== owner && user !== d.owner;
}

/** A text's size in bytes, as UTF-8: what the file takes on disk. */
export function byteLength(text: string): number {
  let n = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return n;
}
