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
 * order, or none. They keep the slashes and `./` of the pattern, and a pattern ending in a slash
 * matches directories only. A name starting with a dot matches only a pattern starting with one.
 */
export function glob(host: Host, pattern: string, cwd: string, user: string): string[] {
  const at = (path: string) => (path.startsWith('/') ? path : `${cwd}/${path}`);
  const lead = /^\/*/.exec(pattern)![0];
  let found = [lead];
  // Each name in the pattern, with the slashes after it.
  for (const [, part = '', slashes] of pattern.slice(lead.length).matchAll(/([^/]+)(\/*)/g)) {
    const next: string[] = [];
    for (const base of found) {
      const add = (name: string) => {
        const full = resolvePath(host, at(base + name), !!slashes);
        if (isDir(host, full) || (!slashes && full in host.fs.files))
          next.push(base + name + slashes);
      };
      if (!hasGlob(part)) {
        add(unescape(part));
        continue;
      }
      const dir = resolvePath(host, at(base || '.'), true);
      const node = host.fs.dirs[dir];
      if (!node || !allowed(host, node, user, R) || !allowed(host, node, user, X)) continue;
      const re = toRegExp(part);
      if (part.startsWith('.')) ['.', '..'].filter((n) => re.test(n)).forEach(add);
      children(host, dir)
        .filter((n) => re.test(n) && (!n.startsWith('.') || part.startsWith('.')))
        .sort(collate)
        .forEach(add);
    }
    found = next;
  }
  return found;
}
