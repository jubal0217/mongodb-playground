import type { Server } from '../playground';
import type { Cmd } from '../shell/run';
import { catalogLines, shortLine, shownReasons } from '../systemd/journal';
import { unitName } from '../systemd/manager';
import { findUser, groupsOf } from '../users';
import { getopt } from './getopt';

/**
 * journalctl from systemd 252. The lab's journal holds what systemd, mongod and firewalld logged
 * for the units the lab acts out, so `-u` is the way to read it, as the docs and systemctl's
 * hints do.
 */
export const journalctl: Cmd = (c) => {
  const p = getopt(
    'journalctl',
    c.argv.slice(1),
    'u:n:exfo:qlba',
    {
      unit: ['u', 1],
      lines: ['n', 1],
      'pager-end': ['e', 0],
      catalog: ['x', 0],
      follow: ['f', 0],
      output: ['o', 1],
      quiet: ['q', 0],
      full: ['l', 0],
      boot: ['b', 0],
      all: ['a', 0],
      'no-pager': ['P', 0],
      'no-hostname': ['H', 0],
    },
    false,
  );
  if ('error' in p) {
    c.err(p.error);
    return 1;
  }
  const opt = (k: string) => p.opts.filter(([o]) => o === k).map(([, v]) => v ?? '');
  const has = (k: string) => p.opts.some(([o]) => o === k);
  if (p.operands.length) {
    c.info("(the lab's journalctl takes options only, such as -u mongod)");
    return 1;
  }
  const sv = c.s.host as Server;
  const units = opt('u').map(unitName);
  const output = opt('o').pop() ?? 'short';
  if (!['short', 'cat'].includes(output)) {
    c.info(`(the lab prints journalctl's short and cat formats, not ${output})`);
    return 1;
  }
  const nArg = opt('n').pop();
  const n = nArg !== undefined ? Number(nArg) : has('e') || has('f') ? 1000 : Infinity;

  // Without adm, systemd-journal or wheel, a user sees only their own entries: none here.
  const user = findUser(sv, c.user);
  const member =
    c.user === 'root' ||
    (user && groupsOf(sv, user).some((g) => ['adm', 'systemd-journal', 'wheel'].includes(g.name)));
  let entries = member ? sv.systemd.journal : [];
  if (!member && !has('q')) {
    c.out(
      'Hint: You are currently not seeing messages from other users and the system.\n' +
        "      Users in groups 'adm', 'systemd-journal', 'wheel' can see all messages.\n" +
        '      Pass -q to turn off this notice.\n',
    );
  }
  if (units.length) entries = entries.filter((e) => units.includes(e.unit));
  // -f shows the last 10 entries, then waits for more.
  const count = has('f') && nArg === undefined ? 10 : n;
  if (Number.isFinite(count)) entries = entries.slice(-count);

  shownReasons(sv, entries);
  if (!entries.length) c.out('-- No entries --\n');
  for (const e of entries) {
    const host = has('H') ? '' : e.host + ' ';
    c.out((output === 'cat' ? e.msg : shortLine(e).text.replace(`${e.host} `, host)) + '\n');
    if (has('x') && output !== 'cat') for (const l of catalogLines(e)) c.out(l + '\n');
  }
  if (!units.length) c.info("(the lab's journal holds only what systemd and mongod logged)");
  if (has('f')) c.info("(the lab can't follow the journal as it grows; run journalctl again)");
  return 0;
};
