import type { Host } from './playground';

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

export type FsError = 'No such file or directory' | 'Is a directory' | 'Not a directory';

export function readFile(host: Host, path: string): { content: string } | { error: FsError } {
  if (path === '/dev/null') return { content: '' };
  if (isDir(host, path)) return { error: 'Is a directory' };
  const f = host.fs.files[path];
  return f ? { content: f.content } : { error: 'No such file or directory' };
}

/** Writes or appends. Returns the error a real open(2) would give, or null. */
export function writeFile(
  host: Host,
  path: string,
  content: string,
  append: boolean,
): FsError | null {
  if (path === '/dev/null') return null;
  if (isDir(host, path)) return 'Is a directory';
  const parent = parentOf(path);
  if (isFile(host, parent)) return 'Not a directory';
  if (!isDir(host, parent)) return 'No such file or directory';
  const f = host.fs.files[path];
  if (f) f.content = append ? f.content + content : content;
  else
    host.fs.files[path] = { content, owner: host.shell.user, group: host.shell.user, mode: 0o644 };
  return null;
}
