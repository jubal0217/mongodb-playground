import { SELINUX_CONTEXT } from '../image';
import type { Call, Cmd } from '../shell/run';
import type { User } from '../users';
import { findUser, groupsOf } from '../users';
import type { LongOpts } from './getopt';
import { getopt, quote } from './getopt';

/** coreutils 8.32 (RHEL 9). Errors end with the pointer to --help that every coreutils tool prints. */
function fail(c: Call, prog: string, msg: string): number {
  c.err(`${msg}Try '${prog} --help' for more information.\n`);
  return 1;
}

/** The user a command runs as, or the user an operand names. */
function who(c: Call, prog: string, name?: string): User | undefined {
  const u = findUser(c.s.host, name ?? c.user);
  if (!u)
    c.err(
      name === undefined
        ? `${prog}: cannot find name for user ID\n`
        : `${prog}: ${quote(name)}: no such user\n`,
    );
  return u;
}

export const whoami: Cmd = (c) => {
  const p = getopt('whoami', c.argv.slice(1), '', {}, false);
  if ('error' in p) return fail(c, 'whoami', p.error);
  const extra = p.operands[0];
  if (extra !== undefined) return fail(c, 'whoami', `whoami: extra operand ${quote(extra)}\n`);
  c.out(c.user + '\n');
  return 0;
};

const ID_LONG: LongOpts = {
  context: ['Z', 0],
  group: ['g', 0],
  groups: ['G', 0],
  name: ['n', 0],
  real: ['r', 0],
  user: ['u', 0],
  zero: ['z', 0],
};

export const id: Cmd = (c) => {
  const p = getopt('id', c.argv.slice(1), 'agnruzGZ', ID_LONG, false);
  if ('error' in p) return fail(c, 'id', p.error);
  const has = (k: string) => p.opts.some(([o]) => o === k);
  const only = ['u', 'g', 'G', 'Z'].filter(has);
  if (p.operands.length > 1) {
    c.info("(the lab's id takes one user at a time)");
    return 1;
  }
  if (only.length > 1) {
    c.err('id: cannot print "only" of more than one choice\n');
    return 1;
  }
  if (has('Z') && p.operands.length) {
    c.err('id: cannot print security context when user specified\n');
    return 1;
  }
  if (!only.length && (has('n') || has('r'))) {
    c.err('id: cannot print only names or real IDs in default format\n');
    return 1;
  }
  const u = who(c, 'id', p.operands[0]);
  if (!u) return 1;
  const gs = groupsOf(c.s.host, u);
  const end = has('z') ? '\0' : '\n';
  const names = has('n');
  const pair = (n: number, name: string) => `${n}(${name})`;
  if (has('Z')) c.out(SELINUX_CONTEXT + end);
  else if (has('u')) c.out((names ? u.name : u.uid) + end);
  else if (has('g')) c.out((names ? gs[0]!.name : u.gid) + end);
  else if (has('G'))
    c.out(gs.map((g) => (names ? g.name : g.gid)).join(has('z') ? '\0' : ' ') + end);
  else {
    const line = `uid=${pair(u.uid, u.name)} gid=${pair(u.gid, gs[0]!.name)} groups=${gs.map((g) => pair(g.gid, g.name)).join(',')}`;
    // id shows the SELinux context of its own process, so only without a user operand.
    c.out(line + (p.operands.length ? '' : ` context=${SELINUX_CONTEXT}`) + '\n');
  }
  return 0;
};

export const groupsCmd: Cmd = (c) => {
  const p = getopt('groups', c.argv.slice(1), '', {}, false);
  if ('error' in p) return fail(c, 'groups', p.error);
  const list = (u: User) =>
    groupsOf(c.s.host, u)
      .map((g) => g.name)
      .join(' ');
  if (!p.operands.length) {
    const u = who(c, 'groups');
    if (!u) return 1;
    c.out(list(u) + '\n');
    return 0;
  }
  let status = 0;
  for (const name of p.operands) {
    const u = who(c, 'groups', name);
    if (u) c.out(`${name} : ${list(u)}\n`);
    else status = 1;
  }
  return status;
};
