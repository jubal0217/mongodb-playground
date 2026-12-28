import { reboot as rebootServer } from '../boot';
import { readFile, resolvePath, stat, writeFile } from '../fs';
import { mounts, processes } from '../machine';
import type { Server } from '../playground';
import type { Call, Cmd } from '../shell/run';
import { runAsRoot } from './systemctl';
import { now } from '../time';
import { PACKAGED, profileList, switchProfile, tunedState } from '../tuned';
import { getopt } from './getopt';

/**
 * What the production notes have you look at on a server besides MongoDB: TuneD, the disk, the
 * clock and swap, and restarting it. Recorded in fixtures/reference/rhel-9.8-os-config; the values
 * of the lab's virtual machine are illustrative.
 */

const server = (c: Call) => c.s.host as Server;

const TUNED_USAGE = `usage: tuned-adm [-h] [--version] [--debug] [--async] [--timeout TIMEOUT]
                 [--loglevel LOGLEVEL]
                 {list,active,off,profile,profile_info,recommend,verify,auto_profile,profile_mode,instance_acquire_devices,get_instances,instance_get_devices}
                 ...
`;

export const tunedAdm: Cmd = (c) => {
  const [verb, ...names] = c.argv.slice(1);
  const sv = server(c);
  const active = (): number => {
    const { profiles } = tunedState(sv);
    c.out(
      profiles.length
        ? `Current active profile: ${profiles.join(' ')}\n`
        : 'No current active profile.\n',
    );
    return profiles.length ? 0 : 1;
  };
  const list = (): number => {
    c.out('Available profiles:\n');
    for (const [name, summary] of profileList(sv))
      c.out(summary ? `${`- ${name}`.padEnd(30)}- ${summary}\n` : `- ${name}\n`);
    active();
    return 0;
  };
  switch (verb) {
    case undefined:
      c.err(TUNED_USAGE);
      return 1;
    case 'active':
      return active();
    case 'list':
      return list();
    case 'recommend':
      c.out('virtual-guest\n');
      return 0;
    case 'off':
    case 'profile': {
      if (verb === 'profile' && !names.length) return list();
      if (c.user !== 'root') {
        c.err('Unable to switch profile: Unauthorized\n');
        c.note('Switching a TuneD profile needs root: put sudo in front of tuned-adm.');
        return 1;
      }
      const failed = switchProfile(sv, verb === 'off' ? [] : names);
      if (!failed) return 0;
      if ('missing' in failed) {
        c.info(
          `(the lab has the files of virtual-guest and the profile it builds on, not those of ${failed.missing})`,
        );
        return 1;
      }
      c.err(`Unable to switch profile: ${failed.error}\n`);
      const known = names.every((n) => PACKAGED.has(n));
      if (!known && failed.error.startsWith('Requested'))
        c.note(
          `A profile is a directory in /etc/tuned with a file tuned.conf in it: /etc/tuned/${names[0]}/tuned.conf`,
        );
      return 1;
    }
    default:
      c.info(`(the lab acts out tuned-adm active, list, profile, recommend and off, not ${verb})`);
      return 1;
  }
};

const DISK = '/dev/vda';
const READ_AHEAD = '/sys/block/vda/queue/read_ahead_kb';

/** The read-ahead in 512-byte sectors, which is what the docs give their values in. */
export const blockdev: Cmd = (c) => {
  const sv = server(c);
  const args = c.argv.slice(1);
  const devices: string[] = [];
  const todo: { set?: string }[] = [];
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!;
    if (a === '--getra') todo.push({});
    else if (a === '--setra') todo.push({ set: args[++k] ?? '' });
    else if (a.startsWith('-')) {
      c.info(`(the lab acts out blockdev --getra and --setra, not ${a})`);
      return 1;
    } else devices.push(a);
  }
  if (!devices.length || !todo.length) {
    c.err("blockdev: no device specified\nTry 'blockdev --help' for more information.\n");
    return 1;
  }
  for (const device of devices) {
    const why = !/^\/dev\/vda[1-4]?$/.test(device)
      ? 'No such file or directory'
      : c.user !== 'root'
        ? 'Permission denied'
        : null;
    if (why) {
      c.err(`blockdev: cannot open ${device}: ${why}\n`);
      if (why.startsWith('No such')) c.note(`This server's disk is ${DISK}: lsblk lists it.`);
      return 1;
    }
    for (const { set } of todo) {
      if (set === undefined) {
        const f = readFile(sv, READ_AHEAD, 'root');
        c.out(`${'content' in f ? Number(f.content) * 2 : 256}\n`);
      } else if (/^\d+$/.test(set)) {
        writeFile(sv, READ_AHEAD, `${Math.floor(Number(set) / 2)}\n`, false, 'root');
      } else {
        c.err(`blockdev: failed to parse command argument: '${set}'\n`);
        return 1;
      }
    }
  }
  return 0;
};

/** A mounted file system's options, as the kernel shows RHEL 9's defaults for its type. */
const OPTIONS: Record<string, string> = {
  xfs: 'rw,relatime,seclabel,attr2,inode64,logbufs=8,logbsize=32k,noquota',
  vfat: 'rw,relatime,fmask=0077,dmask=0077,codepage=437,iocharset=ascii,shortname=winnt,errors=remount-ro',
};

export const findmnt: Cmd = (c) => {
  const p = getopt(
    'findmnt',
    c.argv.slice(1),
    'no:T:',
    { noheadings: ['n', 0], output: ['o', 1], target: ['T', 1] },
    false,
  );
  if ('error' in p) {
    c.err(`${p.error}Try 'findmnt --help' for more information.\n`);
    return 1;
  }
  const opt = (k: string) => p.opts.find(([o]) => o === k)?.[1];
  const [name] = p.operands;
  const target = opt('T');
  if (name === undefined && target === undefined) {
    c.info('(name what to look for: findmnt / or findmnt -T /var/lib/mongo)');
    return 1;
  }
  const sv = server(c);
  const all = mounts(c.s.playground, sv, true).filter((m) => m.type in OPTIONS);
  let found = all.find((m) => m.target === name || m.source === name);
  if (target !== undefined) {
    const path = resolvePath(sv, target, true);
    const there = typeof stat(sv, path, c.user) !== 'string' || all.some((m) => m.target === path);
    const above = all.filter((m) => m.target === '/' || `${path}/`.startsWith(`${m.target}/`));
    if (there) found = above.sort((a, b) => b.target.length - a.target.length)[0];
  }
  if (!found) return 1;
  const values: Record<string, string> = {
    TARGET: found.target,
    SOURCE: found.source,
    FSTYPE: found.type,
    OPTIONS: OPTIONS[found.type]!,
  };
  const columns = (opt('o') ?? 'TARGET,SOURCE,FSTYPE,OPTIONS').toUpperCase().split(',');
  const unknown = columns.find((col) => !(col in values));
  if (unknown !== undefined) {
    c.info(`(the lab's findmnt has the columns ${Object.keys(values).join(', ')})`);
    return 1;
  }
  const headings = !p.opts.some(([o]) => o === 'n');
  const rows = [...(headings ? [columns] : []), columns.map((col) => values[col]!)];
  const width = columns.map((_, k) => Math.max(...rows.map((r) => r[k]!.length)));
  for (const r of rows)
    c.out(
      `${r
        .map((v, k) => v.padEnd(width[k]!))
        .join(' ')
        .trimEnd()}\n`,
    );
  return 0;
};

const two = (n: number) => String(n).padStart(2, '0');
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** chrony 4.8, a few minutes after it found its server. */
export const chronyc: Cmd = (c) => {
  const [verb] = c.argv.slice(1).filter((a) => !a.startsWith('-'));
  const t = now(c.s.playground);
  if (verb === 'tracking') {
    // It asks its source every 64 seconds.
    const at = new Date((t - (t % 64)) * 1000);
    const ref = `${DAYS[at.getUTCDay()]} ${MONTHS[at.getUTCMonth()]} ${two(at.getUTCDate())} ${two(at.getUTCHours())}:${two(at.getUTCMinutes())}:${two(at.getUTCSeconds())} ${at.getUTCFullYear()}`;
    const rows: [string, string][] = [
      ['Reference ID', 'A29FC801 (time.cloudflare.com)'],
      ['Stratum', '4'],
      ['Ref time (UTC)', ref],
      ['System time', '0.000018324 seconds fast of NTP time'],
      ['Last offset', '+0.000021847 seconds'],
      ['RMS offset', '0.000119302 seconds'],
      ['Frequency', '4.182 ppm slow'],
      ['Residual freq', '+0.011 ppm'],
      ['Skew', '0.216 ppm'],
      ['Root delay', '0.003914712 seconds'],
      ['Root dispersion', '0.000641388 seconds'],
      ['Update interval', '64.4 seconds'],
      ['Leap status', 'Normal'],
    ];
    c.out(rows.map(([k, v]) => `${k.padEnd(16)}: ${v}\n`).join(''));
    return 0;
  }
  if (verb === 'sources') {
    c.out('MS Name/IP address         Stratum Poll Reach LastRx Last sample               \n');
    c.out(`${'='.repeat(79)}\n`);
    const last = String(t % 64).padStart(5);
    for (const [state, ip, stratum, sample] of [
      ['^*', '162.159.200.1', 3, '  +18us[  +22us] +/- 2310us'],
      ['^+', '162.159.200.123', 3, '  -41us[  -37us] +/- 2494us'],
      ['^-', '198.51.100.40', 2, ' +712us[ +716us] +/-   21ms'],
      ['^-', '203.0.113.7', 2, '-1088us[-1084us] +/-   34ms'],
    ])
      c.out(
        `${state} ${String(ip).padEnd(27)}${String(stratum).padStart(4)}   6    17 ${last}  ${sample}\n`,
      );
    return 0;
  }
  c.info(`(the lab acts out chronyc tracking and chronyc sources${verb ? `, not ${verb}` : ''})`);
  return 1;
};

export const timedatectl: Cmd = (c) => {
  const [verb] = c.argv.slice(1).filter((a) => !a.startsWith('-'));
  if (verb && verb !== 'status') {
    c.info(`(the lab shows timedatectl's status, and doesn't act out ${verb})`);
    return 1;
  }
  const d = new Date(now(c.s.playground) * 1000);
  const at = `${DAYS[d.getUTCDay()]} ${d.toISOString().slice(0, 19).replace('T', ' ')}`;
  const rows = [
    ['Local time', `${at} UTC`],
    ['Universal time', `${at} UTC`],
    ['RTC time', at],
    ['Time zone', 'UTC (UTC, +0000)'],
    ['System clock synchronized', 'yes'],
    ['NTP service', 'active'],
    ['RTC in local TZ', 'no'],
  ];
  c.out(rows.map(([k, v]) => `${k!.padStart(25)}: ${v}\n`).join(''));
  return 0;
};

/** The image has no swap, so there is nothing to list. */
export const swapon: Cmd = (c) => {
  const other = c.argv.slice(1).find((a) => !/^(--show(=.*)?|-s|--summary|--noheadings)$/.test(a));
  if (other) {
    c.info("(the lab's servers have no swap space, and it only acts out swapon --show)");
    return 1;
  }
  return 0;
};

export const pidof: Cmd = (c) => {
  const names = c.argv.slice(1).filter((a) => !a.startsWith('-'));
  const running = processes(c.s.playground, server(c), true);
  const pids = names.flatMap((name) => {
    const own = name.replace(/.*\//, '');
    return running
      .filter((p) => p.comm === own)
      .map((p) => p.pid)
      .sort((a, b) => b - a);
  });
  if (!pids.length) return 1;
  c.out(`${pids.join(' ')}\n`);
  return 0;
};

/** reboot, shutdown -r now and systemctl reboot. */
export function restart(c: Call): number {
  if (c.user !== 'root') {
    c.err('Call to Reboot failed: Interactive authentication required.\n');
    c.note('Restarting the server needs root: sudo reboot');
    return 1;
  }
  const sv = server(c);
  if (c.s.inline || !c.ctl.terminal) {
    c.info('(the lab restarts a server only for a command typed on its own at its prompt)');
    return 1;
  }
  rebootServer(c.s.playground, sv, { sh: (script) => runAsRoot(c, sv, script) });
  c.ctl.closed = true;
  c.note(
    `${sv.name} went down and came back, so the login ended. Log in again with ssh cloud-user@${sv.ip}`,
    'info',
  );
  return 0;
}

export const rebootCmd: Cmd = (c) => {
  const other = c.argv.slice(1).find((a) => !/^(-r|--reboot|now|\+?0)$/.test(a));
  const prog = c.argv[0]!;
  const asks = prog === 'reboot' || (c.argv.includes('-r') && /^(now|\+?0)$/.test(c.argv.at(-1)!));
  if (other || !asks) {
    c.info(
      "(the lab's servers restart at once and don't stay off: sudo reboot, or sudo shutdown -r now)",
    );
    return 1;
  }
  return restart(c);
};
