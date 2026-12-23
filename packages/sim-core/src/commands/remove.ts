import { collate } from '../collate';
import {
  canChange,
  children,
  isLink,
  parentOf,
  resolvePath,
  stat,
  stickyBlocks,
  touchDir,
} from '../fs';
import type { Ask, FileNode, RmState } from '../playground';
import type { Call, Cmd } from '../shell/run';
import { allowed, R, W, X } from '../users';
import { opts, shq } from './fileops';

/**
 * coreutils 8.32's rm. Its questions were recorded on a terminal
 * (questions.txt, locked.txt and names.txt in fixtures/reference/rhel-9.8-everyday).
 */

const WHEN: Record<string, 'never' | 'once' | 'always'> = {
  never: 'never',
  no: 'never',
  none: 'never',
  once: 'once',
  always: 'always',
  yes: 'always',
};

export const rm: Cmd = (c) => {
  const o = opts(c, 'rm', 'dfiIrRv', {
    dir: ['d', 0],
    force: ['f', 0],
    interactive: ['when', 2],
    recursive: ['r', 0],
    verbose: ['v', 0],
    'no-preserve-root': ['N', 0],
    'preserve-root': ['P', 2],
  });
  if (typeof o === 'number') return o;
  let ask: RmState['ask'] = 'protected';
  let once = false;
  let ignoreMissing = false;
  // The last of -f, -i, -I and --interactive decides.
  for (const [k, v = 'always'] of o.list) {
    let when = ({ f: 'never', i: 'always', I: 'once' } as Record<string, string>)[k];
    if (k === 'when') {
      when = WHEN[Object.keys(WHEN).find((w) => v && w.startsWith(v)) ?? ''];
      if (!when) {
        c.err(
          `rm: invalid argument ‘${v}’ for ‘--interactive’\nValid arguments are:\n` +
            '  - ‘never’, ‘no’, ‘none’\n  - ‘once’\n  - ‘always’, ‘yes’\n' +
            "Try 'rm --help' for more information.\n",
        );
        return 1;
      }
    }
    if (!when) continue;
    ask = when === 'once' ? 'protected' : (when as RmState['ask']);
    once = when === 'once';
    if (k === 'f') ignoreMissing = true;
    else if (when !== 'never') ignoreMissing = false;
  }
  if (!o.args.length) {
    if (ignoreMissing) return 0;
    c.err("rm: missing operand\nTry 'rm --help' for more information.\n");
    return 1;
  }
  const recursive = o.has('r') || o.has('R');
  const n = o.args.length;
  const state: RmState = {
    todo: o.args.map((a) => ({
      path: resolvePath(c.s.host, a),
      shown: a,
      at: 'operand',
      link: a.endsWith('/') && isLink(c.s.host, a),
    })),
    ask,
    ignoreMissing,
    recursive,
    verbose: o.has('v'),
    dir: o.has('d'),
    kept: [],
    user: c.user,
    status: 0,
  };
  if (once && (recursive || n > 3)) {
    const what = `${n} argument${n === 1 ? '' : 's'}${recursive ? ' recursively' : ''}`;
    c.ctl.ask = { ask: { kind: 'rm', ...state, all: true }, prompt: `rm: remove ${what}? ` };
    return 0;
  }
  return work(c, state);
};

/** The answer to rm's question: y goes ahead, anything else keeps what it asked about. */
export function answerRm(c: Call, ask: Extract<Ask, { kind: 'rm' }>, input: string): number {
  const yes = /^[yY]/.test(input);
  const as = { ...c, user: ask.user };
  if (!ask.all) return work(as, ask, yes);
  return yes ? work(as, { ...ask, all: false }) : 0;
}

/** Goes through what's left, up to the next question. `answer` is for the first one. */
function work(c: Call, s: RmState, answer?: boolean): number {
  const host = c.s.host;
  const todo = [...s.todo];
  const kept = [...s.kept];
  let status = s.status;
  const keepAbove = (path: string) => {
    for (let p = path; p !== '/';) kept.push((p = parentOf(p)));
  };
  const fail = (t: RmState['todo'][number], why: string) => {
    c.err(`rm: cannot remove ${shq(t.shown)}: ${why}\n`);
    status = 1;
    keepAbove(t.path);
  };
  while (todo.length) {
    const t = todo.shift()!;
    const said = answer;
    answer = undefined;
    const st = stat(host, t.path, c.user);
    if (typeof st === 'string') {
      if (!s.ignoreMissing || !/^(No such file|Not a directory)/.test(st)) fail(t, st);
      continue;
    }
    if (t.at === 'end' && kept.includes(t.path)) continue;
    const inside = st.dir ? children(host, t.path) : [];
    const readable = allowed(host, st.node, c.user, R) && allowed(host, st.node, c.user, X);
    const enter = st.dir && t.at !== 'end' && (inside.length > 0 || !readable);
    if (st.dir && !s.recursive && (!s.dir || inside.length)) {
      fail(t, s.dir ? 'Directory not empty' : 'Is a directory');
      continue;
    }
    if (st.dir && t.at === 'operand') {
      if (/(^|\/)\.\.?\/*$/.test(t.shown)) {
        c.err(`rm: refusing to remove '.' or '..' directory: skipping ${shq(t.shown)}\n`);
        status = 1;
        continue;
      }
      if (t.path === '/') {
        c.err(
          "rm: it is dangerous to operate recursively on '/'\n" +
            'rm: use --no-preserve-root to override this failsafe\n',
        );
        status = 1;
        continue;
      }
    }

    const file = st.node as FileNode;
    const link = file.link !== undefined;
    // Without -i, rm asks only when a terminal answers, and never about a link's permissions.
    const locked =
      s.ask !== 'never' &&
      !link &&
      (s.ask === 'always' || c.stdinTty) &&
      !allowed(host, st.node, c.user, W);
    if (s.ask === 'always' || locked) {
      if (said === undefined) {
        const what = st.dir
          ? 'directory'
          : link
            ? 'symbolic link'
            : `regular ${!file.size && file.content === '' ? 'empty ' : ''}file`;
        c.ctl.ask = {
          ask: { kind: 'rm', ...s, todo: [t, ...todo], kept, status },
          prompt: `rm: ${enter ? 'descend into' : 'remove'} ${locked ? 'write-protected ' : ''}${what} ${shq(t.shown)}? `,
        };
        return status;
      }
      if (!said) {
        if (st.dir && t.at !== 'end') keepAbove(t.path);
        continue;
      }
    }
    if (enter) {
      const at = (name: string) => ({
        path: `${t.path === '/' ? '' : t.path}/${name}`,
        shown: `${t.shown.replace(/\/+$/, '')}/${name}`,
      });
      todo.unshift(...(readable ? inside.sort(collate).map(at) : []), { ...t, at: 'end' });
      continue;
    }

    if (t.link) {
      if (!s.ignoreMissing) fail(t, 'Not a directory');
      continue;
    }
    const parent = parentOf(t.path);
    if (!canChange(host, parent, c.user) || stickyBlocks(host, parent, file.owner, c.user)) {
      fail(t, 'Permission denied');
    } else if (inside.length) fail(t, readable ? 'Directory not empty' : 'Permission denied');
    else {
      delete (st.dir ? host.fs.dirs : host.fs.files)[t.path];
      touchDir(host, parent);
      if (s.verbose) c.out(`removed ${st.dir ? 'directory ' : ''}${shq(t.shown)}\n`);
    }
  }
  return status;
}
