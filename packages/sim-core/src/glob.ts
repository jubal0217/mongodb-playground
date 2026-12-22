import { collate } from './collate';
import { children, isDir, resolvePath } from './fs';
import type { Host } from './playground';
import { allowed, R, X } from './users';

/** Whether a pattern from the command line has an unquoted glob character in it. */
export const hasGlob = (pattern: string): boolean => /(^|[^\\])[*?[]/.test(pattern);

/** A glob pattern for one path component as a regular expression. `\x` is a literal x. */
function toRegExp(pattern: string): RegExp {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === '\\' && i + 1 < pattern.length) re += escape(pattern[++i]!);
    else if (ch === '*') re += '[^/]*';
    else if (ch === '?') re += '[^/]';
    else if (ch === '[') {
      const end = pattern.indexOf(']', i + 2);
      if (end < 0) re += '\\[';
      else {
        let set = pattern.slice(i + 1, end);
        if (set[0] === '!') set = '^' + set.slice(1);
        re += `[${set.replace(/\\/g, '\\\\')}]`;
        i = end;
      }
    } else re += escape(ch);
  }
  return new RegExp(`^${re}$`);
}
const escape = (ch: string) => ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const unescape = (s: string) => s.replace(/\\(.)/g, '$1');

/**
 * bash's pathname expansion as `user`, from directory `cwd`: the matching paths in collation
 * order, or none. A name starting with a dot matches only a pattern starting with one.
 */
export function glob(host: Host, pattern: string, cwd: string, user: string): string[] {
  const abs = pattern.startsWith('/');
  const at = (path: string) => (path.startsWith('/') ? path : `${cwd}/${path}`);
  let found: string[] = [abs ? '' : '.'];
  const parts = pattern.split('/').filter((p, k) => p || k === 0);
  for (const [k, part] of parts.entries()) {
    if (!part) continue;
    const last = k === parts.length - 1;
    const next: string[] = [];
    for (const base of found) {
      const dir = resolvePath(host, base ? at(base) : '/', true);
      if (!hasGlob(part)) {
        const path = `${base === '.' ? '' : base}${base === '.' ? '' : '/'}${unescape(part)}`;
        const full = resolvePath(host, at(path), !last);
        if (isDir(host, full) || (last && full in host.fs.files)) next.push(path);
        continue;
      }
      const node = host.fs.dirs[dir];
      if (!node || !allowed(host, node, user, R) || !allowed(host, node, user, X)) continue;
      const re = toRegExp(part);
      const names = children(host, dir)
        .filter((n) => re.test(n) && (!n.startsWith('.') || part.startsWith('.')))
        .sort(collate);
      for (const n of names) {
        const path = base === '.' ? n : `${base}/${n}`;
        if (last || isDir(host, resolvePath(host, at(path), true))) next.push(path);
      }
    }
    found = next;
  }
  return found.filter((p) => p !== '.' && p !== '');
}
