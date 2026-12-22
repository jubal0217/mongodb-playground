import { KERNEL } from './image';
import { findPackage } from './packages/catalog';
import type { Playground, Server, ShellState } from './playground';
import { BOOT_LEAD } from './playground';
import { unitState } from './systemd/manager';
import { now } from './time';

/**
 * The lab's VMs: Red Hat's KVM guest image at 2 vCPUs, 4 GiB of RAM and a 20 GB disk. The
 * partition layout is the image definition's (osbuild/images, RHEL 9 qcow2): a 1 MiB BIOS boot
 * partition, a 200 MiB EFI partition, a 1 GiB XFS /boot and an XFS root grown to fill the disk,
 * no swap. Sizes in use, memory use, load and process sizes are illustrative.
 */
export const CPUS = 2;
/** MemTotal: 4 GiB less what the kernel keeps. mongod's cache size is worked out from it. */
export const MEM_TOTAL_MB = 3735;
export const MEM_TOTAL_KB = MEM_TOTAL_MB * 1024;

export const bootTime = (pg: Playground): number => pg.start - BOOT_LEAD;
export const uptimeSeconds = (pg: Playground): number => now(pg) - bootTime(pg);

/** A made-up but stable hex string for a server: its machine ID or boot ID. */
export function hexId(seed: string, n = 32): string {
  let h = 2166136261;
  let out = '';
  for (let k = 0; out.length < n; k++) {
    for (const ch of `${seed}:${k}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    out += h.toString(16).padStart(8, '0');
  }
  return out.slice(0, n);
}

/** The kernel's build stamp, as uname -v and /proc/version show it. Illustrative. */
export const KERNEL_BUILD = '#1 SMP PREEMPT_DYNAMIC Tue Apr 14 09:31:27 EDT 2026';
export const PROC_VERSION =
  `Linux version ${KERNEL} (mockbuild@x86-64-01.build.eng.rdu2.redhat.com) ` +
  `(gcc (GCC) 11.5.0 20240719 (Red Hat 11.5.0-11.el9), GNU ld version 2.35.2-69.el9) ${KERNEL_BUILD}\n`;

/** Load averages: near idle, a little higher while mongod runs. Stable for each minute. */
export function loadAverage(pg: Playground, sv: Server): [number, number, number] {
  const minute = Math.floor(now(pg) / 60);
  const wobble = (k: number) =>
    (parseInt(hexId(`${sv.name}${minute}`, 8).slice(k * 2, k * 2 + 2), 16) % 8) / 100;
  const base = sv.mongod ? 0.02 : 0;
  return [base + wobble(0), base / 2 + wobble(1) / 2, wobble(2) / 4];
}

// ---------------------------------------------------------------------------------------------
// Memory, in kB.

export interface Memory {
  total: number;
  free: number;
  used: number;
  shared: number;
  buffers: number;
  cache: number;
  available: number;
}

export function memory(sv: Server): Memory {
  const total = MEM_TOTAL_KB;
  const mongod = sv.mongod ? 168_000 : 0;
  const firewalld = sv.firewalld ? 44_000 : 0;
  const used = 322_000 + mongod + firewalld;
  const buffers = 5_200;
  const cache = 498_000 + (sv.mongod ? 96_000 : 0) + Object.keys(sv.rpm).length * 3_000;
  const shared = 16_900;
  const free = total - used - buffers - cache;
  return { total, free, used, shared, buffers, cache, available: free + cache - 52_000 };
}

// ---------------------------------------------------------------------------------------------
// Disk: sizes in 1 KiB blocks.

export interface Mount {
  source: string;
  type: string;
  size: number;
  used: number;
  target: string;
  inodes: number;
  iused: number;
}

/** What the image itself takes on / (in KiB), before anything is installed. */
const ROOT_USED = 1_706_000;

export function mounts(pg: Playground, sv: Server, loggedIn: boolean): Mount[] {
  const installed = Object.keys(sv.rpm).reduce(
    (n, name) => n + Math.ceil((findPackage(name)?.installedSize ?? 0) / 1024),
    0,
  );
  const data = Object.entries(sv.fs.files)
    .filter(([p]) => p.startsWith('/var/lib/mongo/') || p.startsWith('/var/log/mongodb/'))
    .reduce((n, [, f]) => n + Math.ceil((f.size ?? f.content.length) / 4096) * 4, 0);
  const shm = Math.floor(MEM_TOTAL_KB / 2);
  const run = Math.floor(MEM_TOTAL_KB / 5);
  const list: Mount[] = [
    {
      source: 'devtmpfs',
      type: 'devtmpfs',
      size: 4096,
      used: 0,
      target: '/dev',
      inodes: 475_712,
      iused: 395,
    },
    {
      source: 'tmpfs',
      type: 'tmpfs',
      size: shm,
      used: 0,
      target: '/dev/shm',
      inodes: 478_080,
      iused: 1,
    },
    {
      source: 'tmpfs',
      type: 'tmpfs',
      size: run,
      used: 8_756,
      target: '/run',
      inodes: 819_200,
      iused: 571,
    },
    {
      source: '/dev/vda4',
      type: 'xfs',
      size: 19_651_584,
      used: ROOT_USED + installed + data,
      target: '/',
      inodes: 9_838_592,
      iused: 33_904 + Object.keys(sv.fs.files).length,
    },
    {
      source: '/dev/vda3',
      type: 'xfs',
      size: 983_040,
      used: 239_520,
      target: '/boot',
      inodes: 524_288,
      iused: 32,
    },
    {
      source: '/dev/vda2',
      type: 'vfat',
      size: 204_580,
      used: 7_216,
      target: '/boot/efi',
      inodes: 0,
      iused: 0,
    },
  ];
  if (loggedIn) {
    list.push({
      source: 'tmpfs',
      type: 'tmpfs',
      size: Math.floor(MEM_TOTAL_KB / 10),
      used: 4,
      target: '/run/user/1000',
      inodes: 95_616,
      iused: 22,
    });
  }
  void pg;
  return list;
}

/** lsblk: the disk and its partitions, in bytes. */
export const DISK = {
  name: 'vda',
  majMin: '252:0',
  size: 20 * 1024 ** 3,
  parts: [
    { name: 'vda1', majMin: '252:1', size: 1024 ** 2, mount: '', fstype: '', label: '', uuid: '' },
    {
      name: 'vda2',
      majMin: '252:2',
      size: 200 * 1024 ** 2,
      mount: '/boot/efi',
      fstype: 'vfat',
      label: '',
      uuid: '7B77-95E7',
    },
    {
      name: 'vda3',
      majMin: '252:3',
      size: 1024 ** 3,
      mount: '/boot',
      fstype: 'xfs',
      label: 'boot',
      uuid: 'd8c0dc68-e3cc-4c7c-b5c1-5cf7cba0d1ff',
    },
    {
      name: 'vda4',
      majMin: '252:4',
      size: 20 * 1024 ** 3 - 1225 * 1024 ** 2 - 17 * 1024 * 1024,
      mount: '/',
      fstype: 'xfs',
      label: 'root',
      uuid: '2c5d8f8a-4d8e-4b5f-8e4c-9b1f8d3a6e21',
    },
  ],
};

// ---------------------------------------------------------------------------------------------
// Processes.

export interface Proc {
  pid: number;
  ppid: number;
  user: string;
  /** Seconds since 1970 it started. */
  start: number;
  /** Its command line, and its name (comm) as ps -o comm and top show it. */
  cmd: string;
  comm: string;
  tty: string;
  stat: string;
  /** Virtual and resident size in KiB, CPU time used in seconds. */
  vsz: number;
  rss: number;
  shr: number;
  cpu: number;
}

/**
 * What runs on the image after boot (D14): kernel threads and services. PIDs follow the boot
 * order of a RHEL 9 guest; sizes are illustrative.
 */
const IMAGE_PROCS: [number, number, string, number, string, string, number, number, number][] = [
  // pid, ppid, user, seconds after boot, comm, cmd, vsz, rss, shr
  [
    1,
    0,
    'root',
    0,
    'systemd',
    '/usr/lib/systemd/systemd --switched-root --system --deserialize 31',
    108_352,
    17_284,
    10_496,
  ],
  [2, 0, 'root', 0, 'kthreadd', '[kthreadd]', 0, 0, 0],
  [3, 2, 'root', 0, 'pool_workqueue_', '[pool_workqueue_release]', 0, 0, 0],
  [4, 2, 'root', 0, 'kworker/R-rcu_g', '[kworker/R-rcu_g]', 0, 0, 0],
  [5, 2, 'root', 0, 'kworker/R-sync_', '[kworker/R-sync_wq]', 0, 0, 0],
  [6, 2, 'root', 0, 'kworker/R-slub_', '[kworker/R-slub_flushwq]', 0, 0, 0],
  [7, 2, 'root', 0, 'kworker/R-netns', '[kworker/R-netns]', 0, 0, 0],
  [12, 2, 'root', 0, 'kworker/R-mm_pe', '[kworker/R-mm_percpu_wq]', 0, 0, 0],
  [14, 2, 'root', 0, 'rcu_tasks_kthre', '[rcu_tasks_kthread]', 0, 0, 0],
  [15, 2, 'root', 0, 'ksoftirqd/0', '[ksoftirqd/0]', 0, 0, 0],
  [16, 2, 'root', 0, 'rcu_preempt', '[rcu_preempt]', 0, 0, 0],
  [17, 2, 'root', 0, 'migration/0', '[migration/0]', 0, 0, 0],
  [19, 2, 'root', 0, 'cpuhp/0', '[cpuhp/0]', 0, 0, 0],
  [20, 2, 'root', 0, 'cpuhp/1', '[cpuhp/1]', 0, 0, 0],
  [22, 2, 'root', 0, 'migration/1', '[migration/1]', 0, 0, 0],
  [23, 2, 'root', 0, 'ksoftirqd/1', '[ksoftirqd/1]', 0, 0, 0],
  [27, 2, 'root', 0, 'kdevtmpfs', '[kdevtmpfs]', 0, 0, 0],
  [29, 2, 'root', 0, 'kauditd', '[kauditd]', 0, 0, 0],
  [30, 2, 'root', 0, 'khungtaskd', '[khungtaskd]', 0, 0, 0],
  [31, 2, 'root', 0, 'oom_reaper', '[oom_reaper]', 0, 0, 0],
  [33, 2, 'root', 0, 'kcompactd0', '[kcompactd0]', 0, 0, 0],
  [34, 2, 'root', 0, 'ksmd', '[ksmd]', 0, 0, 0],
  [35, 2, 'root', 0, 'khugepaged', '[khugepaged]', 0, 0, 0],
  [59, 2, 'root', 0, 'kswapd0', '[kswapd0]', 0, 0, 0],
  [192, 2, 'root', 1, 'xfsaild/vda4', '[xfsaild/vda4]', 0, 0, 0],
  [
    601,
    1,
    'root',
    2,
    'systemd-journal',
    '/usr/lib/systemd/systemd-journald',
    34_640,
    14_480,
    13_312,
  ],
  [615, 1, 'root', 2, 'systemd-udevd', '/usr/lib/systemd/systemd-udevd', 34_820, 11_640, 8_704],
  [702, 1, 'root', 3, 'auditd', '/sbin/auditd', 51_444, 3_840, 2_816],
  [
    727,
    1,
    'dbus',
    3,
    'dbus-broker-lau',
    '/usr/bin/dbus-broker-launch --scope system --audit',
    10_812,
    4_896,
    4_096,
  ],
  [
    728,
    727,
    'dbus',
    3,
    'dbus-broker',
    'dbus-broker --log 4 --controller 9 --machine-id {machine} --max-bytes 536870912 --max-fds 4096 --max-matches 131072 --audit',
    5_128,
    3_200,
    2_688,
  ],
  [729, 1, 'root', 3, 'irqbalance', '/usr/sbin/irqbalance --foreground', 76_448, 3_840, 3_328],
  [731, 1, 'root', 3, 'systemd-logind', '/usr/lib/systemd/systemd-logind', 19_208, 8_448, 7_424],
  [733, 1, 'chrony', 3, 'chronyd', '/usr/sbin/chronyd -F 2', 85_488, 3_712, 3_200],
  [
    762,
    1,
    'root',
    4,
    'NetworkManager',
    '/usr/sbin/NetworkManager --no-daemon',
    259_772,
    19_456,
    16_384,
  ],
  [
    771,
    1,
    'root',
    4,
    'qemu-ga',
    '/usr/bin/qemu-ga --method=virtio-serial --path=/dev/virtio-ports/org.qemu.guest_agent.0 -F/etc/qemu-ga/fsfreeze-hook',
    82_256,
    2_304,
    2_048,
  ],
  [
    889,
    1,
    'root',
    6,
    'tuned',
    '/usr/bin/python3 -Es /usr/sbin/tuned -l -P',
    291_016,
    30_720,
    12_288,
  ],
  [
    893,
    1,
    'root',
    6,
    'sshd',
    'sshd: /usr/sbin/sshd -D [listener] 0 of 10-100 startups',
    16_084,
    9_216,
    7_936,
  ],
  [901, 1, 'root', 6, 'rsyslogd', '/usr/sbin/rsyslogd -n', 160_368, 6_016, 4_352],
  [905, 1, 'root', 6, 'crond', '/usr/sbin/crond -n', 222_248, 3_200, 2_816],
  [
    907,
    1,
    'root',
    6,
    'agetty',
    '/sbin/agetty -o -p -- \\u --noclear - linux',
    221_580,
    1_920,
    1_792,
  ],
  [
    908,
    1,
    'root',
    6,
    'agetty',
    '/sbin/agetty -o -p -- \\u --keep-baud 115200,57600,38400,9600 - vt220',
    221_620,
    2_048,
    1_920,
  ],
  [1104, 1, 'root', 40, 'rhsmcertd', '/usr/bin/rhsmcertd', 26_904, 2_560, 2_304],
];

/** The PIDs a login takes: sshd's privileged and user processes, systemd --user, bash. */
export function loginPids(sv: Server): {
  priv: number;
  user: number;
  systemd: number;
  bash: number;
} {
  const bash = (sv.outer[0] ?? sv.shell).pid ?? 0;
  return { priv: bash - 13, systemd: bash - 10, user: bash - 1, bash };
}

/** Gives a new shell its PID, after the ones sshd and systemd --user took for the login. */
export function assignShellPid(sv: Server, shell: ShellState, login: boolean): void {
  if (shell.pid !== undefined) return;
  const step = login ? 14 : 3;
  sv.systemd.nextPid += step;
  shell.pid = sv.systemd.nextPid - 1;
}

/** Everything running on a server right now, by PID. The caller adds itself. */
export function processes(pg: Playground, sv: Server, loggedIn: boolean): Proc[] {
  const boot = bootTime(pg);
  const up = Math.max(1, now(pg) - boot);
  const machine = hexId(`${sv.name}:machine`);
  const procs: Proc[] = IMAGE_PROCS.map(([pid, ppid, user, at, comm, cmd, vsz, rss, shr]) => ({
    pid,
    ppid,
    user,
    start: boot + at,
    comm,
    cmd: cmd.replace('{machine}', machine),
    tty: comm === 'agetty' ? (cmd.includes('vt220') ? 'ttyS0' : 'tty1') : '?',
    stat: vsz === 0 ? (comm.startsWith('kworker/R') ? 'I<' : 'S') : pid === 1 ? 'Ss' : 'Ss',
    vsz,
    rss,
    shr,
    // A few hundredths of a second each at boot, and a little more as the hours go by.
    cpu:
      vsz === 0
        ? 0
        : Math.round(
            (((pid % 7) + 1) * 0.03 +
              (pid === 1 ? 1.2 : 0) +
              Math.min(up, 86400) * 0.00002 * ((pid % 3) + 1)) *
              100,
          ) / 100,
  }));
  if (sv.firewalld) {
    const pid = sv.firewalld.pid;
    procs.push({
      pid,
      ppid: 1,
      user: 'root',
      start: Math.floor((unitState(sv, 'firewalld.service').activeEnter ?? 0) / 1000),
      comm: 'firewalld',
      cmd: '/usr/bin/python3 -s /usr/sbin/firewalld --nofork --nopid',
      tty: '?',
      stat: 'Ssl',
      vsz: 290_376,
      rss: 46_592,
      shr: 19_456,
      cpu: 0.39,
    });
  }
  if (sv.mongod) {
    const m = sv.mongod;
    const secs = Math.max(0, now(pg) - Math.floor(m.started / 1000));
    procs.push({
      pid: m.pid,
      ppid: 1,
      user: 'mongod',
      start: Math.floor(m.started / 1000),
      comm: 'mongod',
      cmd: `/usr/bin/mongod -f /etc/mongod.conf`,
      tty: '?',
      stat: 'Ssl',
      vsz: 2_961_504,
      rss: 168_000 + Math.min(secs, 3600) * 6,
      shr: 77_020,
      cpu: 0.6 + Math.floor(secs / 250) * 0.01,
    });
  }
  if (loggedIn && (sv.outer[0] ?? sv.shell).pid !== undefined) {
    const l = loginPids(sv);
    const at = sv.lastLogin ?? pg.start;
    const login = (
      pid: number,
      ppid: number,
      user: string,
      comm: string,
      cmd: string,
      tty = '?',
      stat = 'S',
    ) =>
      procs.push({
        pid,
        ppid,
        user,
        start: at,
        comm,
        cmd,
        tty,
        stat,
        vsz: 20_000,
        rss: 7_000,
        shr: 5_000,
        cpu: 0,
      });
    login(l.priv, 893, 'root', 'sshd-session', 'sshd-session: cloud-user [priv]', '?', 'Ss');
    login(l.systemd, 1, 'cloud-user', 'systemd', '/usr/lib/systemd/systemd --user', '?', 'Ss');
    login(l.systemd + 2, l.systemd, 'cloud-user', '(sd-pam)', '(sd-pam)');
    login(l.user, l.priv, 'cloud-user', 'sshd-session', 'sshd-session: cloud-user@pts/0');
    login(l.bash, l.user, 'cloud-user', 'bash', '-bash', 'pts/0', 'Ss');
    let parent = l.bash;
    for (const sh of [...sv.outer, sv.shell].slice(1)) {
      if (sh.pid === undefined) continue;
      login(sh.pid - 1, parent, 'root', 'sudo', 'sudo -i', 'pts/0', 'S');
      login(sh.pid, sh.pid - 1, sh.user, 'bash', '-bash', 'pts/0', 'S');
      parent = sh.pid;
    }
  }
  return procs.sort((a, b) => a.pid - b.pid);
}
