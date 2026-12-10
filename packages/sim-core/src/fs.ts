import { umaskFor } from './image';
import { writeSetting } from './kernel';
import type { Host } from './playground';
import { allowed, primaryGroup, R, W, X } from './users';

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
    return null;
  }
  if (!allowed(host, host.fs.dirs[parentOf(path)]!, user, W)) return 'Permission denied';
  host.fs.files[path] = {
    content,
    owner: user,
    group: primaryGroup(host, user),
    mode: 0o666 & ~umaskFor(user),
  };
  return null;
}
