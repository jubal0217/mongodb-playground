import type { DirNode, FileNode, Host } from './playground';

/**
 * Users and groups come from the server's own /etc/passwd and /etc/group, so a change to those
 * files (by a package's scriptlet, or by the learner) is what the rest of the sim sees.
 */
export interface User {
  name: string;
  uid: number;
  gid: number;
  home: string;
  shell: string;
}
export interface Group {
  name: string;
  gid: number;
  members: string[];
}

const rows = (host: Host, path: string): string[][] =>
  (host.fs.files[path]?.content ?? '')
    .split('\n')
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split(':'));

export function users(host: Host): User[] {
  return rows(host, '/etc/passwd')
    .filter((r) => r.length >= 7 && /^\d+$/.test(r[2]!) && /^\d+$/.test(r[3]!))
    .map((r) => ({ name: r[0]!, uid: +r[2]!, gid: +r[3]!, home: r[5]!, shell: r[6]! }));
}

export function groups(host: Host): Group[] {
  return rows(host, '/etc/group')
    .filter((r) => r.length >= 4 && /^\d+$/.test(r[2]!))
    .map((r) => ({ name: r[0]!, gid: +r[2]!, members: r[3]!.split(',').filter(Boolean) }));
}

export const findUser = (host: Host, name: string): User | undefined =>
  users(host).find((u) => u.name === name);

/** The user's groups as `id` lists them: the primary group, then the others in file order. */
export function groupsOf(host: Host, user: User): Group[] {
  const all = groups(host);
  const primary = all.find((g) => g.gid === user.gid) ?? {
    name: String(user.gid),
    gid: user.gid,
    members: [],
  };
  return [primary, ...all.filter((g) => g.gid !== user.gid && g.members.includes(user.name))];
}

export const R = 4;
export const W = 2;
export const X = 1;

/** The kernel's check: owner bits, else group bits, else other bits. Root reads, writes and searches anything. */
export function allowed(host: Host, node: FileNode | DirNode, user: string, want: number): boolean {
  if (user === 'root') return true;
  let bits = node.mode & 0o7;
  if (node.owner === user) bits = (node.mode >> 6) & 0o7;
  else {
    const u = findUser(host, user);
    if (u && groupsOf(host, u).some((g) => g.name === node.group)) bits = (node.mode >> 3) & 0o7;
  }
  return (bits & want) === want;
}

/** The group a new file gets: the user's primary group. */
export function primaryGroup(host: Host, user: string): string {
  const u = findUser(host, user);
  return u ? (groups(host).find((g) => g.gid === u.gid)?.name ?? String(u.gid)) : user;
}

/**
 * `groupadd -r NAME` then `useradd -M -r -g NAME ...`, as a package's %pre scriptlet runs them:
 * each takes the highest free system ID (999 down, SYS_UID_MAX and SYS_GID_MAX in login.defs).
 * Does nothing if the user exists.
 */
export function addSystemAccount(
  host: Host,
  name: string,
  { home, shell, comment }: { home: string; shell: string; comment: string },
): void {
  const free = (used: number[]) => {
    let id = 999;
    while (used.includes(id)) id--;
    return id;
  };
  let group = groups(host).find((g) => g.name === name);
  if (!group) {
    const gid = free(groups(host).map((g) => g.gid));
    appendLine(host, '/etc/group', `${name}:x:${gid}:`);
    group = { name, gid, members: [] };
  }
  if (findUser(host, name)) return;
  const uid = free(users(host).map((u) => u.uid));
  appendLine(host, '/etc/passwd', `${name}:x:${uid}:${group.gid}:${comment}:${home}:${shell}`);
}

function appendLine(host: Host, path: string, line: string): void {
  const f = host.fs.files[path];
  if (f) f.content = f.content.replace(/\n?$/, '\n') + line + '\n';
}
