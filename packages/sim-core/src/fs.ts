import { newContext } from './contexts';
import { umaskFor } from './image';
import { writeSetting } from './kernel';
import type { DirNode, FileNode, Host } from './playground';
import { allowed, primaryGroup, R, W, X } from './users';

/**
 * The lab clock, for file times: exec() points it at the playground's clock for each line typed,
 * so the files a command writes get the time the lab is at, not the machine's.
 */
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

/** Turns `path` into an absolute, normalized path, relative to the shell's working directory. */
export function resolvePath(host: Host, path: string): string {
  const full = path.startsWith('/') ? path : `${host.shell.cwd}/${path}`;
  const parts: string[] = [];
  for (const p of full.split('/')) {
    if (!p || p === '.') continue;
    if (p === '..') parts.pop();
    else parts.push(p);
  }
  return '/' + parts.join('/');
}

export function parentOf(path: string): string {
  return path.slice(0, path.lastIndexOf('/')) || '/';
}

export const isDir = (host: Host, path: string): boolean => path in host.fs.dirs;
export const isFile = (host: Host, path: string): boolean => path in host.fs.files;

export type FsError =
  | 'No such file or directory'
  | 'Is a directory'
  | 'Not a directory'
  | 'Permission denied'
  | 'Too many levels of symbolic links'
  | 'Invalid argument';

/** Path lookup as the kernel does it: every directory on the way must exist and be searchable. */
function walk(host: Host, path: string, user: string): FsError | null {
  const parts = path.split('/').filter(Boolean);
  let dir = '';
  for (let k = 0; k < parts.length - 1; k++) {
    if (!allowed(host, host.fs.dirs[dir || '/']!, user, X)) return 'Permission denied';
    dir += '/' + parts[k];
    if (isFile(host, dir)) return 'Not a directory';
    if (!isDir(host, dir)) return 'No such file or directory';
  }
  if (parts.length && !allowed(host, host.fs.dirs[dir || '/']!, user, X))
    return 'Permission denied';
  return null;
}

/** Whether `cd` into `path` works for `user`. */
export function enterDir(host: Host, path: string, user: string): FsError | null {
  const e = walk(host, path, user);
  if (e) return e;
  if (!isDir(host, path))
    return isFile(host, path) ? 'Not a directory' : 'No such file or directory';
  return allowed(host, host.fs.dirs[path]!, user, X) ? null : 'Permission denied';
}

export function readFile(
  host: Host,
  path: string,
  user: string,
  depth = 0,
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
    // Follow a symbolic link, relative to its own directory. The kernel gives up after 40.
    if (depth >= 40) return { error: 'Too many levels of symbolic links' };
    const target = f.link.startsWith('/') ? f.link : `${parentOf(path)}/${f.link}`;
    return readFile(host, normalize(target), user, depth + 1);
  }
  return allowed(host, f, user, R) ? { content: f.content } : { error: 'Permission denied' };
}

/** Removes `.`, `..` and repeated slashes from an absolute path. */
function normalize(path: string): string {
  const parts: string[] = [];
  for (const p of path.split('/')) {
    if (!p || p === '.') continue;
    if (p === '..') parts.pop();
    else parts.push(p);
  }
  return '/' + parts.join('/');
}

/** Writes or appends as `user`. Returns the error a real open(2) would give, or null. */
export function writeFile(
  host: Host,
  path: string,
  content: string,
  append: boolean,
  user: string,
): FsError | null {
  if (path === '/dev/null') return null;
  const e = walk(host, path, user);
  if (e) return e;
  if (isDir(host, path)) return 'Is a directory';
  const f = host.fs.files[path];
  if (f) {
    if (!allowed(host, f, user, W)) return 'Permission denied';
    const setting = writeSetting(path, content);
    if (setting === 'Invalid argument') return setting;
    if (setting !== null) f.content = setting;
    else f.content = append ? f.content + content : content;
    delete f.size;
    f.mtime = fileNow();
    return null;
  }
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
    const target = normalize(f.link.startsWith('/') ? f.link : `${parentOf(path)}/${f.link}`);
    return target === path ? 'Too many levels of symbolic links' : stat(host, target, user, true);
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
