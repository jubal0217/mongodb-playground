import { queries } from '@playground/sim-core';
import type { Playground, Server } from '@playground/sim-core';
import { mongodStartedWith, ranInShell, startFirst, typed } from './checks';
import type { Hint, HintContext, Verdict } from './define';
import { defineScenario, no, ok } from './define';
import { withMongodb } from './start';

const NODES = [{ name: 'mongodb0', ip: '10.0.0.10', hostname: 'mongodb0.example.net' }];

const THP = '/sys/kernel/mm/transparent_hugepage';
/** What the docs' service sets, for the memory allocator of MongoDB 8.0 and later. */
const HUGE_PAGES: Record<string, string> = {
  [`${THP}/enabled`]: 'always',
  [`${THP}/defrag`]: 'defer+madvise',
  [`${THP}/khugepaged/max_ptes_none`]: '0',
  '/proc/sys/vm/overcommit_memory': '1',
};
const UNIT = 'enable-transparent-huge-pages.service';
const UNIT_FILE = `/etc/systemd/system/${UNIT}`;
const PROFILE = 'virtual-guest-thp';
const PROFILE_FILE = `/etc/tuned/${PROFILE}/tuned.conf`;
const READ_AHEAD = '/sys/block/vda/queue/read_ahead_kb';

const server = (pg: Playground, k: number): Server => pg.servers[k]!;
const fileText = (pg: Playground, k: number, path: string): string | null =>
  server(pg, k).fs.files[path]?.content ?? null;

/** The unit's file has the docs' lines: where they stand and blank lines don't matter. */
function unitWritten(pg: Playground, k: number): Verdict {
  const text = fileText(pg, k, UNIT_FILE);
  if (text === null) return no('missing');
  const flat = text.replace(/\s+/g, ' ');
  const lines = [
    'Type=oneshot',
    'Before=mongod.service',
    'WantedBy=basic.target',
    ...Object.entries(HUGE_PAGES).map(([path, value]) => `echo ${value} | tee ${path} `),
  ];
  return lines.every((l) => flat.includes(l)) ? ok : no('different');
}

function hugePages(pg: Playground, k: number): Verdict {
  const wrong = Object.entries(HUGE_PAGES).find(
    ([path, value]) => queries.kernelSetting(server(pg, k), path) !== value,
  );
  return wrong ? no(`other:${wrong[0]}`) : ok;
}

/** The read-ahead in 512-byte sectors, as the docs give it, from what a profile sets in KiB. */
const sectors = (kib: string | undefined): number | null =>
  kib !== undefined && /^\d+$/.test(kib) ? Number(kib) * 2 : null;
const fits = (n: number | null): boolean => n !== null && n >= 8 && n <= 32;

function profileWritten(pg: Playground, k: number): Verdict {
  if (fileText(pg, k, PROFILE_FILE) === null) return no('missing');
  const sets = queries.tunedWouldSet(server(pg, k), PROFILE);
  if (!sets) return no('broken');
  return sets[`${THP}/enabled`] === 'always' ? ok : no('different');
}

function readAheadWritten(pg: Playground, k: number): Verdict {
  const v = profileWritten(pg, k);
  if (!v.ok) return v;
  const sets = queries.tunedWouldSet(server(pg, k), PROFILE)!;
  return fits(sectors(sets[READ_AHEAD])) ? ok : no('no-read-ahead');
}

function profileActive(pg: Playground, k: number): Verdict {
  const sv = server(pg, k);
  if (!queries.tunedProfiles(sv).includes(PROFILE)) return no('not-active');
  const now = queries.kernelSetting(sv, READ_AHEAD) ?? undefined;
  return fits(sectors(now)) ? ok : no('old');
}

/** The profile is in use, and the read-ahead it gives was looked at. */
function profileChecked(pg: Playground, k: number): Verdict {
  const active = profileActive(pg, k);
  if (!active.ok) return active;
  const { bash } = server(pg, k).worked;
  const switched = bash.findLastIndex((l) => typed('tuned-adm profile').test(l));
  const look = /\bblockdev [^;&|]*--(?:getra|report)|\bcat [^;&|]*read_ahead_kb/;
  return bash.slice(Math.max(switched, 0)).some((l) => look.test(l)) ? ok : no('not-looked');
}

/** Where the settings of this lab are kept. A restart shows something once they are all there. */
const KEPT = ['/etc/sysctl.conf', '/etc/sysctl.d', '/etc/tuned', '/etc/systemd/system'];
const restartedSince = (pg: Playground, k: number): boolean =>
  queries.restartedWith(server(pg, k), KEPT);

/** A sysctl key has its value now, and will have it after a restart. */
const sysctlKept =
  (key: string, good: (value: string) => boolean) =>
  (pg: Playground, k: number): Verdict => {
    const sv = server(pg, k);
    const now = queries.kernelSetting(sv, `/proc/sys/${key.replaceAll('.', '/')}`);
    const later = queries.sysctlFileValue(sv, key);
    if (later === null || !good(later)) return no(now && good(now) ? 'runtime-only' : 'missing');
    return now && good(now) ? ok : no('not-applied');
  };

/** Writes a line to sysctl.conf and applies it, or only what is left of that. */
const sysctlHint =
  (add: string, apply: string, what: string) =>
  (c: HintContext): Hint =>
    c.why === 'not-applied'
      ? {
          text: 'The line is in the file, and the kernel has not read it yet. Apply it:',
          type: c.cmd(apply),
        }
      : {
          text:
            c.why === 'runtime-only'
              ? 'The kernel has the value now, but no file does, so a restart drops it. Add it to sysctl.conf:'
              : `${what} Add the line to sysctl.conf and apply it:`,
          type: [...c.cmd(add), ...c.cmd(apply)],
        };

const writeUnit = (c: HintContext, text: string): Hint => ({ text, type: c.cmd('os-thp-unit') });

const restartHint = (c: HintContext): Hint => ({
  text: 'Restart the server. The connection ends, and you log in again:',
  type: [...c.cmd('os-restart'), ...c.cmd('os-log-in-again')],
});

export const osConfig = defineScenario({
  id: 'os-config',
  title: 'Tune RHEL 9 for MongoDB',
  version: '9.0',
  docmap: 'os-config.yaml',
  nodes: NODES,
  start: withMongodb(NODES),
  steps: [
    {
      id: 'startup-warnings',
      title: "Read mongod's startup warnings",
      docs: ['os-connect', 'os-checklist'],
      check: (pg, k) =>
        queries.ranInShell(server(pg, k), typed('mongosh(?![^;&|]*--(?:nodb|version|help))'))
          ? ok
          : no('not-connected'),
      hint: (c) =>
        startFirst(c) ?? {
          text: 'Connect to mongod. It lists what it found when it started:',
          type: c.cmd('os-connect'),
        },
    },
    {
      id: 'huge-pages-service',
      title: 'Write a service for huge pages',
      docs: ['os-thp-unit'],
      check: unitWritten,
      hint: (c) =>
        c.why === 'different'
          ? writeUnit(
              c,
              "The service file is there, but it doesn't have all the lines of the docs. Write it again:",
            )
          : writeUnit(c, 'Write the service file, with the text of the docs:'),
    },
    {
      id: 'start-service',
      title: 'Start the service',
      docs: ['os-thp-reload', 'os-thp-start'],
      check: hugePages,
      hint: (c) => {
        const { bash } = server(c.pg, c.server).worked;
        const written = bash.findLastIndex((l) => l.includes('/etc/systemd/system/'));
        return bash.slice(written + 1).some((l) => typed('systemctl daemon-reload').test(l))
          ? { text: 'systemd knows the file now. Start the service:', type: c.cmd('os-thp-start') }
          : {
              text: 'Have systemd read the new file, then start the service:',
              type: [...c.cmd('os-thp-reload'), ...c.cmd('os-thp-start')],
            };
      },
    },
    {
      id: 'check-huge-pages',
      title: 'Check the values',
      docs: ['os-thp-verify'],
      check: ranInShell('cat [^;|]*transparent_hugepage/(?:enabled|defrag)'),
      hint: (c) => ({
        text: 'Print the four values the service sets:',
        type: c.cmd('os-thp-verify'),
      }),
    },
    {
      id: 'service-at-boot',
      title: 'Start it at every boot',
      docs: ['os-thp-enable'],
      check: (pg, k) =>
        queries.unitEnabled(server(pg, k), UNIT, 'basic.target') ? ok : no('disabled'),
      hint: (c) => ({
        text: 'The service ran once. Enable it, so that it runs at each boot:',
        type: c.cmd('os-thp-enable'),
      }),
    },
    {
      id: 'tuned-profile',
      title: 'Write a TuneD profile',
      docs: ['os-tuned-active', 'os-tuned-directory', 'os-tuned-file'],
      check: profileWritten,
      hint: (c) => {
        const there = `/etc/tuned/${PROFILE}` in server(c.pg, c.server).fs.dirs;
        const type = [...(there ? [] : c.cmd('os-tuned-directory')), ...c.cmd('os-tuned-file')];
        return {
          text:
            c.why === 'missing'
              ? 'Make a directory for your own profile, and write its file:'
              : c.why === 'broken'
                ? "TuneD can't read the profile's file. Write it again:"
                : "The profile doesn't set huge pages to always. Write its file again:",
          type,
        };
      },
    },
    {
      id: 'read-ahead',
      title: 'Lower the read-ahead',
      docs: ['os-read-ahead', 'os-checklist-read-ahead'],
      check: readAheadWritten,
      hint: (c) => {
        const has = /^\[disk\]/m.test(fileText(c.pg, c.server, PROFILE_FILE) ?? '');
        return has || c.why !== 'no-read-ahead'
          ? {
              text: 'The profile has no read-ahead between 8 and 32 sectors. Write its file again, then add the read-ahead:',
              type: [...c.cmd('os-tuned-file'), ...c.cmd('os-read-ahead')],
            }
          : {
              text: 'Add a disk section to the profile, with a read-ahead of 32 sectors:',
              type: c.cmd('os-read-ahead'),
            };
      },
    },
    {
      id: 'use-profile',
      title: 'Switch to the profile',
      docs: ['os-tuned-use', 'os-read-ahead-check'],
      check: profileChecked,
      hint: (c) =>
        c.why === 'not-looked'
          ? {
              text: 'TuneD runs your profile. Look at the read-ahead the disk has now:',
              type: c.cmd('os-read-ahead-check'),
            }
          : {
              text:
                c.why === 'old'
                  ? 'TuneD runs the profile as it was before you changed the file. Switch to it again:'
                  : 'Have TuneD use your profile:',
              type: c.cmd('os-tuned-use'),
            },
    },
    {
      id: 'swappiness',
      title: 'Keep MongoDB out of swap',
      docs: ['os-swappiness', 'os-sysctl-apply'],
      check: sysctlKept('vm.swappiness', (v) => v === '0' || v === '1'),
      hint: sysctlHint('os-swappiness', 'os-sysctl-apply', 'Set vm.swappiness to 1.'),
    },
    {
      id: 'keepalive',
      title: 'Shorten the TCP keepalive',
      docs: ['os-keepalive', 'os-sysctl-apply-again'],
      check: sysctlKept('net.ipv4.tcp_keepalive_time', (v) => v === '120'),
      hint: sysctlHint(
        'os-keepalive',
        'os-sysctl-apply-again',
        'Set the keepalive to 120 seconds.',
      ),
    },
    {
      id: 'file-system',
      title: 'Check the file system',
      docs: ['os-file-system'],
      optional: true,
      group: 'More checks',
      check: ranInShell('(?:findmnt|df [^;&|]*-\\S*T|lsblk [^;&|]*-\\S*f)'),
      hint: (c) => ({
        text: 'See which file system holds the data, and how it is mounted:',
        type: c.cmd('os-file-system'),
      }),
    },
    {
      id: 'disk-scheduler',
      title: 'Check the disk scheduler',
      docs: ['os-scheduler'],
      optional: true,
      group: 'More checks',
      check: ranInShell('cat [^;&|]*/queue/scheduler'),
      hint: (c) => ({
        text: 'See which scheduler the disk uses, the one in brackets:',
        type: c.cmd('os-scheduler'),
      }),
    },
    {
      id: 'limits',
      title: "Check mongod's limits",
      docs: ['os-limits'],
      optional: true,
      group: 'More checks',
      check: ranInShell('(?:cat|grep) [^;&|]*/proc/[^/;&|]+/limits'),
      hint: (c) => ({
        text: 'Read the limits of the running mongod:',
        type: c.cmd('os-limits'),
      }),
    },
    {
      id: 'clock',
      title: 'Check the clock',
      docs: ['os-clock'],
      optional: true,
      group: 'More checks',
      check: ranInShell('(?:chronyc (?:tracking|sources)|timedatectl)'),
      hint: (c) => ({
        text: 'See whether the clock follows a time server:',
        type: c.cmd('os-clock'),
      }),
    },
    {
      id: 'restart-server',
      title: 'Restart the server',
      docs: ['os-restart', 'os-log-in-again'],
      check: (pg, k) => (restartedSince(pg, k) ? ok : no('not-restarted')),
      hint: restartHint,
    },
    {
      id: 'what-stayed',
      title: 'See what stayed',
      docs: ['os-values', 'os-read-ahead-again', 'os-connect-again'],
      check: (pg, k) => {
        const sv = server(pg, k);
        if (!restartedSince(pg, k)) return no('not-restarted');
        if (!sv.mongod) return mongodStartedWith(pg, k);
        if (
          !queries.ranSinceRestart(
            sv,
            typed('(?:sysctl (?!-[pw]\\b|--(?:system|load|write))\\S+|cat [^;&|]*/proc/sys/)'),
          )
        )
          return no('not-looked');
        return queries.ranSinceRestart(sv, typed('mongosh')) ? ok : no('not-connected');
      },
      hint: (c) => {
        const { why, cmd } = c;
        if (why === 'not-restarted') return restartHint(c);
        const stopped = startFirst(c);
        if (stopped) return stopped;
        const values = [...cmd('os-values'), ...cmd('os-read-ahead-again')];
        return why === 'not-looked'
          ? {
              text: "Print the values once more, and connect to see mongod's warnings:",
              type: [...values, ...cmd('os-connect-again')],
            }
          : {
              text: 'Connect to mongod, and compare its warnings with the first time:',
              type: cmd('os-connect-again'),
            };
      },
    },
  ],
  proof: (pg) => {
    const sv = server(pg, 0);
    const read = (path: string) => queries.kernelSetting(sv, path);
    return `after a restart: huge pages ${read(`${THP}/enabled`)}, swappiness ${read('/proc/sys/vm/swappiness')}, keepalive ${read('/proc/sys/net/ipv4/tcp_keepalive_time')} s, read-ahead ${sectors(read(READ_AHEAD) ?? undefined)} sectors`;
  },
});
