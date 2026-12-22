import upstream from '../../../../content/upstream/mongodb-selinux.json';
import { newDirPath, parentOf, resolvePath } from '../fs';
import { umaskFor } from '../image';
import type { Cmd } from '../shell/run';
import { allowed, primaryGroup, W, X } from '../users';

/**
 * git 2.52 from RHEL 9's AppStream, as far as the install page needs it: `git clone` of
 * MongoDB's SELinux policy. The files are the repository's own (content/upstream); git's
 * messages are the ones it printed cloning that commit on a terminal.
 */

const POLICY_URL = /^https:\/\/github\.com\/mongodb\/mongodb-selinux(\.git)?\/?$/;

export const git: Cmd = (c) => {
  const [sub, ...rest] = c.argv.slice(1);
  if (sub === '--version' || sub === 'version') {
    c.out('git version 2.52.1\n');
    return 0;
  }
  if (sub !== 'clone') {
    c.info("(the lab's git clones https://github.com/mongodb/mongodb-selinux, and nothing else)");
    return 1;
  }
  const args = rest.filter((a) => !a.startsWith('-'));
  const [url, dirArg] = args;
  if (!url) {
    c.err('fatal: You must specify a repository to clone.\n\n');
    c.err('usage: git clone [<options>] [--] <repo> [<dir>]\n');
    return 129;
  }
  if (!POLICY_URL.test(url)) {
    c.info("(the lab's git clones https://github.com/mongodb/mongodb-selinux, and nothing else)");
    return 1;
  }
  const host = c.s.host;
  const name = dirArg ?? 'mongodb-selinux';
  const dir = newDirPath(resolvePath(host, name));
  const taken =
    host.fs.dirs[dir] &&
    Object.keys({ ...host.fs.files, ...host.fs.dirs }).some((p) => p.startsWith(dir + '/'));
  if (taken || host.fs.files[dir]) {
    c.err(`fatal: destination path '${name}' already exists and is not an empty directory.\n`);
    return 128;
  }
  const parent = host.fs.dirs[parentOf(dir)];
  if (!parent || !allowed(host, parent, c.user, W | X)) {
    c.err(`fatal: could not create work tree dir '${name}': Permission denied\n`);
    return 128;
  }

  c.err(`Cloning into '${name}'...\n`);
  for (const l of upstream.clone) c.err(l + '\n');
  c.s.playground.clock += 1;

  const own = { owner: c.user, group: primaryGroup(host, c.user) };
  const mask = umaskFor(c.user);
  for (const d of ['', '/.git', '/selinux']) {
    host.fs.dirs[dir + d] = { ...own, mode: 0o777 & ~mask };
  }
  for (const [path, f] of Object.entries(upstream.files)) {
    host.fs.files[`${dir}/${path}`] = { ...own, content: f.text, mode: 0o666 & ~mask };
  }
  return 0;
};
