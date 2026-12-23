import { collate } from '../collate';
import { contextOf, newContext } from '../contexts';
import {
  canChange,
  children,
  fileNow,
  isLink,
  newDirPath,
  parentOf,
  readFile,
  resolvePath,
  stat,
  stickyBlocks,
  touchDir,
  writeFile,
} from '../fs';
import { umaskFor } from '../image';
import type { Ask, CopyState, DirNode, FileNode } from '../playground';
import type { Call, Cmd } from '../shell/run';
import { allowed, primaryGroup, R, W } from '../users';
import { create, mtime, opts, permissions, shq } from './fileops';

/**
 * coreutils 8.32's cp and mv. Their questions were recorded on a terminal
 * (questions.txt, locked.txt and names.txt in fixtures/reference/rhel-9.8-everyday).
 */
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
      typeof dst === 'string' && dst !== 'No such file or directory'
        ? `${prog}: failed to access ${shq(destArg)}: ${dst}\n`
        : `${prog}: target ${shq(destArg)} is not a directory\n`,
    );
    return 1;
  }
  if (typeof dst === 'string' && dst !== 'No such file or directory') {
    c.err(`${prog}: failed to access ${shq(destArg)}: ${dst}\n`);
    return 1;
  }
  const dir = resolvePath(host, destArg, true);
  // The last of -i and -n decides, and mv's -f too; cp -f is about files that don't open.
  const last = o.list.filter(([k]) => k === 'i' || k === 'n' || (k === 'f' && prog === 'mv')).pop();
  return work(c, {
    prog,
    todo: args.slice(0, -1).map((arg) => {
      const src = resolvePath(host, arg);
      const name = src.split('/').pop() || '/';
      return {
        src,
        shown: arg,
        to: intoDir ? `${dir === '/' ? '' : dir}/${name}` : dest,
        toShown: intoDir ? `${destArg.replace(/\/+$/, '')}/${name}` : destArg,
        operand: true,
      };
    }),
    written: [],
    copied: [],
    existing: ({ i: 'ask', n: 'skip', f: 'replace' } as const)[last?.[0] ?? ''] ?? 'default',
    recursive: o.has('r') || o.has('R') || o.has('a'),
    preserve: o.has('p') || o.has('a'),
    // Copying directories, or with -P or -d, cp copies a link itself.
    links: prog === 'cp' && ['r', 'R', 'a', 'P', 'd'].some(o.has) && !o.has('L'),
    force: o.has('f'),
    verbose: o.has('v'),
    user: c.user,
    status: 0,
  });
}

/** The answer to cp's or mv's question: y replaces the file, anything else keeps it. */
export function answerCopy(
  c: Call,
  ask: Extract<Ask, { kind: 'overwrite' }>,
  input: string,
): number {
  return work({ ...c, user: ask.user }, ask, /^[yY]/.test(input));
}

type Task = CopyState['todo'][number];
/**
 * What became of one task: done, left alone, failed, waiting for an answer to a question, or a
 * directory whose entries come next.
 */
type Outcome = 'done' | 'skipped' | 'failed' | { question: string } | { next: Task[] };

/** Copies or moves what's left, up to the next question. `answer` is for the first one. */
function work(c: Call, s: CopyState, answer?: boolean): number {
  const todo = [...s.todo];
  const written = [...s.written];
  const copied = [...s.copied];
  let status = s.status;
  while (todo.length) {
    const t = todo.shift()!;
    const st: CopyState = { ...s, written, copied };
    const r = s.prog === 'cp' ? copy(c, t, st, answer) : move(c, t, st, answer);
    answer = undefined;
    if (r === 'failed') status = 1;
    else if (r === 'done') {
      if (t.operand) {
        written.push(t.to);
        copied.push(t.src);
      }
    } else if (r !== 'skipped' && 'next' in r) {
      todo.unshift(...r.next);
    } else if (r !== 'skipped') {
      c.ctl.ask = {
        ask: { kind: 'overwrite', ...s, todo: [t, ...todo], written, copied, status },
        prompt: `${s.prog}: ${r.question}? `,
      };
      return status;
    }
  }
  return status;
}

/** A file one of the earlier operands was just copied or moved to isn't written again. */
function justWritten(c: Call, s: CopyState, t: Task): boolean {
  if (!t.operand || !s.written.includes(t.to)) return false;
  c.err(`${s.prog}: will not overwrite just-created ${shq(t.toShown)} with ${shq(t.shown)}\n`);
  return true;
}

/** What to do about a file that is already there: go on, leave it, or ask about it. */
function existing(
  c: Call,
  s: CopyState,
  node: FileNode | DirNode,
  toShown: string,
  answer: boolean | undefined,
): 'go' | 'skipped' | { question: string } {
  if (s.existing === 'skip') return 'skipped';
  const link = 'link' in node && node.link !== undefined;
  const locked = !link && !allowed(c.s.host, node, c.user, W);
  // Without -i or -f, mv asks on a terminal before it replaces a file the user can't write.
  const asks =
    s.existing === 'ask' || (s.prog === 'mv' && s.existing === 'default' && locked && c.stdinTty);
  if (!asks || answer) return 'go';
  if (answer === false) return 'skipped';
  if (!locked) return { question: `overwrite ${shq(toShown)}` };
  const mode = (node.mode & 0o7777).toString(8).padStart(4, '0');
  return {
    question:
      s.prog === 'mv' || s.force
        ? `replace ${shq(toShown)}, overriding mode ${mode} (${permissions(node.mode)})`
        : `unwritable ${shq(toShown)} (mode ${mode}, ${permissions(node.mode)}); try anyway`,
  };
}

function copy(c: Call, t: Task, f: CopyState, answer?: boolean): Outcome {
  const { src, shown, toShown } = t;
  const host = c.s.host;
  const st = stat(host, src, c.user, !f.links);
  // A directory may be copied to a name typed with a slash at its end.
  const to = typeof st !== 'string' && st.dir ? newDirPath(t.to) : t.to;
  if (t.end) {
    if (f.preserve) host.fs.dirs[to]!.mtime = t.end;
    return 'skipped';
  }
  if (typeof st === 'string') {
    c.err(`cp: cannot stat ${shq(shown)}: ${st}\n`);
    return 'failed';
  }
  if (src === to) {
    c.err(`cp: ${shq(shown)} and ${shq(toShown)} are the same file\n`);
    return 'failed';
  }
  if (t.operand && !st.dir && f.copied.includes(src)) {
    c.err(`cp: warning: source file ${shq(shown)} specified more than once\n`);
    return 'skipped';
  }
  const dst = stat(host, to, c.user, true);
  if (typeof dst === 'string' && dst !== 'No such file or directory' && !to.endsWith('/')) {
    c.err(`cp: cannot stat ${shq(toShown)}: ${dst}\n`);
    return 'failed';
  }
  if (st.dir) {
    if (!f.recursive) {
      c.err(`cp: -r not specified; omitting directory ${shq(shown)}\n`);
      return 'failed';
    }
    // cp goes through the whole directory, and stops only where it meets the copy inside it.
    const top = t.top ?? { to, shown, toShown };
    if (src === top.to) {
      c.err(`cp: cannot copy a directory, ${shq(top.shown)}, into itself, ${shq(top.toShown)}\n`);
      return 'failed';
    }
    if (!allowed(host, st.node, c.user, R)) {
      c.err(`cp: cannot access ${shq(shown)}: Permission denied\n`);
      return 'failed';
    }
    if (typeof dst !== 'string' && !dst.dir) {
      c.err(`cp: cannot overwrite non-directory ${shq(toShown)} with directory ${shq(shown)}\n`);
      return 'failed';
    }
    const made = typeof dst === 'string';
    if (made) {
      const parent = parentOf(to);
      const pst = stat(host, parent, c.user, true);
      if (typeof pst === 'string' || !pst.dir || !canChange(host, parent, c.user)) {
        const why =
          typeof pst === 'string' ? pst : !pst.dir ? 'Not a directory' : 'Permission denied';
        c.err(`cp: cannot create directory ${shq(toShown)}: ${why}\n`);
        return 'failed';
      }
      const node = st.node as DirNode;
      host.fs.dirs[to] = {
        owner: f.preserve && c.user === 'root' ? node.owner : c.user,
        group: f.preserve && c.user === 'root' ? node.group : primaryGroup(host, c.user),
        mode: f.preserve ? node.mode : node.mode & ~umaskFor(c.user),
        mtime: fileNow(),
      };
      const ctx = newContext(to, parent, pst.node as DirNode);
      if (ctx) host.fs.dirs[to]!.context = ctx;
      touchDir(host, parent);
    }
    const next = children(host, src)
      .sort(collate)
      .map((name) => ({
        top,
        src: `${src === '/' ? '' : src}/${name}`,
        shown: `${shown.replace(/\/$/, '')}/${name}`,
        to: `${to}/${name}`,
        toShown: `${toShown}/${name}`,
      }));
    if (f.verbose && made) c.out(`${shq(shown)} -> ${shq(toShown)}\n`);
    return { next: [...next, { ...t, end: mtime(st.node) }] };
  }
  if (typeof dst !== 'string') {
    const go = existing(c, f, dst.node, toShown, answer);
    if (go !== 'go') return go;
    if (justWritten(c, f, t)) return 'failed';
    if (dst.dir) {
      c.err(`cp: cannot overwrite directory ${shq(toShown)} with non-directory\n`);
      return 'failed';
    }
  }
  if (f.verbose) c.out(`${shq(shown)} -> ${shq(toShown)}\n`);
  const link = (st.node as FileNode).link;
  const r = link === undefined ? readFile(host, src, c.user) : { content: '' };
  if ('error' in r) {
    c.err(`cp: cannot open ${shq(shown)} for reading: ${r.error}\n`);
    return 'failed';
  }
  const node = st.node as FileNode;
  // cp -f removes a file it can't open, then makes a new one.
  const replace =
    typeof dst !== 'string' &&
    (link !== undefined || (f.force && !allowed(host, dst.node, c.user, W)));
  if (
    replace &&
    (!canChange(host, parentOf(to), c.user) ||
      stickyBlocks(host, parentOf(to), dst.node.owner, c.user))
  ) {
    c.err(`cp: cannot remove ${shq(toShown)}: Permission denied\n`);
    return 'failed';
  }
  if (replace) delete host.fs.files[to];
  if (replace && f.verbose) c.out(`removed ${shq(toShown)}\n`);
  if (typeof dst !== 'string' && !replace) {
    if (!allowed(host, dst.node, c.user, W)) {
      c.err(`cp: cannot create regular file ${shq(toShown)}: Permission denied\n`);
      return 'failed';
    }
    const out = dst.node as FileNode;
    const e = writeFile(host, resolvePath(host, to, true), r.content, false, c.user);
    if (e) {
      c.err(`cp: error writing ${shq(toShown)}: ${e}\n`);
      return 'failed';
    }
    if (node.size !== undefined) out.size = node.size;
    if (f.preserve) preserve(c, out, node);
    return 'done';
  }
  const e = create(c, to, r.content, node.mode);
  if (e) {
    c.err(`cp: cannot create regular file ${shq(toShown)}: ${e}\n`);
    return 'failed';
  }
  const out = host.fs.files[to]!;
  if (node.size !== undefined) out.size = node.size;
  if (link !== undefined) Object.assign(out, { link, mode: 0o777 });
  if (f.preserve) preserve(c, out, node);
  return 'done';
}

/** cp -p: the mode and time, and for root the owner. */
function preserve(c: Call, to: FileNode, from: FileNode): void {
  to.mode = from.mode;
  to.mtime = mtime(from);
  if (c.user === 'root') Object.assign(to, { owner: from.owner, group: from.group });
}

function move(c: Call, t: Task, f: CopyState, answer?: boolean): Outcome {
  const { src, shown, toShown } = t;
  const host = c.s.host;
  const st = stat(host, src, c.user);
  // A directory may be moved to a name typed with a slash at its end.
  const to = typeof st !== 'string' && st.dir ? newDirPath(t.to) : t.to;
  if (typeof st === 'string') {
    c.err(`mv: cannot stat ${shq(shown)}: ${st}\n`);
    return 'failed';
  }
  if (src === to) {
    c.err(`mv: ${shq(shown)} and ${shq(toShown)} are the same file\n`);
    return 'failed';
  }
  if (shown.endsWith('/') && isLink(host, shown)) {
    c.err(`mv: cannot move ${shq(shown)} to ${shq(toShown)}: Not a directory\n`);
    return 'failed';
  }
  if (st.dir && (to + '/').startsWith(src === '/' ? '/' : src + '/')) {
    c.err(`mv: cannot move ${shq(shown)} to a subdirectory of itself, ${shq(toShown)}\n`);
    return 'failed';
  }
  const dst = stat(host, to, c.user);
  if (typeof dst === 'string' && dst !== 'No such file or directory' && !to.endsWith('/')) {
    c.err(`mv: cannot stat ${shq(toShown)}: ${dst}\n`);
    return 'failed';
  }
  if (typeof dst !== 'string') {
    const go = existing(c, f, dst.node, toShown, answer);
    if (go !== 'go') return go;
    if (!st.dir && justWritten(c, f, t)) return 'failed';
    if (dst.dir && !st.dir) {
      c.err(`mv: cannot overwrite directory ${shq(toShown)} with non-directory\n`);
      return 'failed';
    }
    if (!dst.dir && st.dir) {
      c.err(`mv: cannot overwrite non-directory ${shq(toShown)} with directory ${shq(shown)}\n`);
      return 'failed';
    }
    if (dst.dir && children(host, to).length) {
      c.err(`mv: cannot move ${shq(shown)} to ${shq(toShown)}: Directory not empty\n`);
      return 'failed';
    }
  }
  const from = parentOf(src);
  const into = parentOf(to);
  const ist = !to
    ? 'No such file or directory'
    : to.endsWith('/')
      ? 'Not a directory'
      : stat(host, into, c.user, true);
  if (typeof ist === 'string' || !ist.dir) {
    const why = typeof ist === 'string' ? ist : 'Not a directory';
    c.err(`mv: cannot move ${shq(shown)} to ${shq(toShown)}: ${why}\n`);
    return 'failed';
  }
  if (
    !canChange(host, from, c.user) ||
    !canChange(host, into, c.user) ||
    stickyBlocks(host, from, st.node.owner, c.user)
  ) {
    c.err(`mv: cannot move ${shq(shown)} to ${shq(toShown)}: Permission denied\n`);
    return 'failed';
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
  if (f.verbose) c.out(`renamed ${shq(shown)} -> ${shq(toShown)}\n`);
  return 'done';
}
