import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createPlayground, exec, SECONDS_PER_COMMAND } from '../src';
import type { Playground, Server } from '../src';
import { collate } from '../src/collate';
import { columns } from '../src/commands/fileops';
import { ssRender } from '../src/commands/netinfo';
import { PLAYGROUNDS } from './playgrounds';
import { replay } from './transcript';

/**
 * Everyday commands recorded in RHEL 9.8 containers (fixtures/reference/rhel-9.8-everyday).
 * The text tools work on the same files in the lab and must print the same thing. Elsewhere a
 * container differs from the lab's VMs (disks, memory, SELinux, sessions), so the checks there
 * are on what doesn't depend on the machine: messages, headers, column layout and sort order.
 */

const dir = new URL('../fixtures/reference/rhel-9.8-everyday/', import.meta.url);

interface Run {
  cmd: string;
  out: string[];
  status: number;
}

/** A recording: `$ command`, its output, `[status]`. */
function recording(name: string): Run[] {
  const runs: Run[] = [];
  let cur: Run | null = null;
  for (const line of readFileSync(new URL(name, dir), 'utf8').split('\n')) {
    // Output with no newline at its end runs into the status: `# for[0]`.
    const glued = /^(.+)\[(\d+)\]$/.exec(line);
    if (line.startsWith('$ ') && (!cur || cur.status >= 0)) {
      cur = { cmd: line.slice(2), out: [], status: -1 };
      runs.push(cur);
    } else if (cur && /^\[\d+\]$/.test(line) && cur.status < 0)
      cur.status = Number(line.slice(1, -1));
    else if (cur && glued && cur.status < 0) {
      cur.out.push(glued[1]!);
      cur.status = Number(glued[2]);
    } else if (cur && cur.status < 0) cur.out.push(line);
  }
  return runs;
}

const find = (runs: Run[], cmd: string): Run => {
  const r = runs.find((x) => x.cmd === cmd);
  if (!r) throw new Error(`not recorded: ${cmd}`);
  return r;
};

/** Runs one line in the lab: output without info lines or trailing spaces, and the status. */
function run(pg: Playground, cmd: string): { pg: Playground; out: string[]; status: number } {
  const r = exec(pg, cmd);
  const server = r.playground.servers[r.playground.at ?? 0]!;
  return {
    pg: r.playground,
    out: r.output.filter((l) => l.kind !== 'info').map((l) => l.text.trimEnd()),
    status: server.shell.status,
  };
}

const trim = (lines: string[]) => lines.map((l) => l.trimEnd());

describe('everyday commands: recorded terminal sessions', () => {
  // [recording, the server it ran on]
  for (const [name, at] of [
    ['questions.txt', 0],
    ['names.txt', 2],
    ['root.txt', 1],
    ['settings.txt', 1],
    ['shell.txt', 2],
  ] as const) {
    it(name, () => {
      const pg = { ...PLAYGROUNDS['three-servers-replset-ready']!(), at };
      const { actual, expected } = replay(readFileSync(new URL(name, dir), 'utf8'), pg);
      expect(actual).toEqual(expected);
    });
  }
});

describe('everyday commands: sleep, ulimit and names that make no valid hostname', () => {
  let pg = { ...PLAYGROUNDS['three-servers-replset-ready']!(), at: 1 };
  // The container's limits, which the ulimit cases start from.
  pg.servers[1]!.shell.limits = { n: [20000, 20000] };
  for (const r of recording('commands.txt')) {
    const got = run(pg, r.cmd);
    pg = got.pg as typeof pg;
    it(r.cmd, () => {
      expect(got.out).toEqual(trim(r.out));
      expect(got.status).toBe(r.status);
    });
  }
});

describe('everyday commands: text tools on the recorded files', () => {
  const runs = recording('text.txt');
  // The recorded mongod.conf and /etc/hosts, put on a lab server before replaying.
  const conf = find(runs, 'cat -n mongod.conf').out.map((l) => l.replace(/^ +\d+\t/, ''));
  const both = find(runs, 'head mongod.conf /etc/hosts').out;
  const hosts = both.slice(both.indexOf('==> /etc/hosts <==') + 1);
  // These read files the lab's server has differently (passwd, the repositories), or print a
  // random name or the full usage text.
  const skip = new Set([
    'grep -r mongodb /etc/hosts /etc/yum.repos.d',
    'grep mongod /etc/passwd',
    'sort -t: -k3 -n /etc/passwd | head -5',
    'sort -t: -k3,3n /etc/passwd | tail -3',
    'wc /etc/hosts /etc/passwd',
    "sed -i 's/x/y/' /etc/mongod.conf",
    'sed',
    'sed -n',
    // glibc's en_US tables treat a tab and a space apart with -f; the lab's order doesn't.
    'sort -f /etc/hosts',
  ]);
  let pg = PLAYGROUNDS['one-server']!();
  const sv = pg.servers[0]! as Server;
  sv.fs.files['/etc/mongod.conf'] = {
    content: conf.join('\n') + '\n',
    owner: 'root',
    group: 'root',
    mode: 0o644,
  };
  sv.fs.files['/etc/hosts']!.content = hosts.join('\n') + '\n';
  for (const r of runs) {
    const got = run(pg, r.cmd);
    pg = got.pg;
    if (skip.has(r.cmd)) continue;
    it(r.cmd, () => {
      expect(got.out).toEqual(trim(r.out));
      expect(got.status).toBe(r.status);
    });
  }
  it("sed -i in a directory the user can't write: a temporary file name, then status 4", () => {
    const r = find(runs, "sed -i 's/x/y/' /etc/mongod.conf");
    const got = run(PLAYGROUNDS['one-server']!(), "sed -i 's/x/y/' /etc/hosts");
    expect(r.out[0]).toMatch(
      /^sed: couldn't open temporary file \/etc\/sed\w{6}: Permission denied$/,
    );
    expect(got.out[0]).toMatch(
      /^sed: couldn't open temporary file \/etc\/sed\w{6}: Permission denied$/,
    );
    expect(got.status).toBe(r.status);
  });
});

describe('everyday commands: options of the file and text tools', () => {
  // Recorded after text.txt, on the same mongod.conf and /etc/hosts, with umask 0002 as a login
  // has. Left out: long listings (SELinux, XFS sizes and dates are the VM's, not a container's),
  // colours (a terminal shows them, the lab doesn't), the container home's own dotfiles, and
  // rm -i, which read end-of-input as its answers.
  const runs = recording('options.txt');
  const texts = recording('text.txt');
  const conf = find(texts, 'cat -n mongod.conf').out.map((l) => l.replace(/^ +\d+\t/, ''));
  const both = find(texts, 'head mongod.conf /etc/hosts').out;
  const hosts = both.slice(both.indexOf('==> /etc/hosts <==') + 1);
  const skip = /^(ls -l|ls -ld|ls -lh|ls -lS|ls -1A|ls --color|grep --color|rm -i)/;
  let pg = PLAYGROUNDS['one-server']!();
  const sv = pg.servers[0]! as Server;
  sv.fs.files['/etc/mongod.conf'] = {
    content: conf.join('\n') + '\n',
    owner: 'root',
    group: 'root',
    mode: 0o644,
  };
  sv.fs.files['/etc/hosts']!.content = hosts.join('\n') + '\n';
  const seen = new Map<string, number>();
  for (const r of runs) {
    const got = run(pg, r.cmd);
    pg = got.pg;
    const n = (seen.get(r.cmd) ?? 0) + 1;
    seen.set(r.cmd, n);
    if (skip.test(r.cmd)) continue;
    it(n > 1 ? `${r.cmd} (${n})` : r.cmd, () => {
      expect(got.out).toEqual(trim(r.out));
      expect(got.status).toBe(r.status);
    });
  }
});

describe('everyday commands: files', () => {
  const runs = recording('files.txt');
  // Messages and plain names, which don't depend on the machine.
  const compare = new Set([
    'mkdir lab',
    'mkdir lab/x/y',
    'mkdir -p lab/x/y',
    'mkdir /etc/lab',
    'touch /etc/lab.conf',
    'cp notes.txt lab/',
    'cp lab copy',
    'cp -r lab copy',
    'cp nosuch x',
    'cp notes.txt /etc/',
    'cp',
    'cp notes.txt',
    'mv notes.txt n2.txt',
    'mv nosuch x',
    'mv n2.txt /etc/',
    'mv',
    'rm nosuch',
    'rm lab',
    'rm -r lab',
    'rm -rf copy',
    'rm -f nosuch',
    'rm',
    'mkdir',
    'touch',
    'ls nosuch',
    'ls -y',
    'ls --bogus',
    'ls -la /etc/sudoers.d',
    'ls -l /etc/sudoers.d',
    'ls /root',
    'ls -d /etc',
    'ls -a lab 2>&1',
  ]);
  let pg = PLAYGROUNDS['one-server']!();
  const seen = new Set<string>();
  for (const r of runs) {
    const got = run(pg, r.cmd);
    pg = got.pg;
    // `mkdir lab` was typed twice: the second time it exists.
    const key = seen.has(r.cmd) ? `${r.cmd} (again)` : r.cmd;
    seen.add(r.cmd);
    if (!compare.has(r.cmd)) continue;
    it(key, () => {
      expect(got.out).toEqual(trim(r.out));
      expect(got.status).toBe(r.status);
    });
  }
});

describe('everyday commands: messages, headers and layout', () => {
  const all = ['system.txt', 'disk.txt', 'network.txt', 'processes.txt', 'services.txt'].flatMap(
    recording,
  );
  const lab = () => PLAYGROUNDS['three-servers-replset-ready']!();

  const exact = [
    'hostname foo',
    'hostname -y',
    'hostnamectl bogus',
    'uname',
    'uname -m',
    'uname -s',
    'uname -o',
    'uname -p',
    'uname -i',
    'uname -x',
    'date bogus',
    'df -h /nosuch',
    'ip a show eth9',
    'ip bogus',
    'ip -4 route show',
    'getent hosts mongodb1.example.net',
    'getent hosts nosuch',
    'getent hosts 10.0.0.11',
    'getent passwd cloud-user',
    'getent group wheel',
    'getent ahosts mongodb1.example.net',
    'getent bogus x',
    'getent',
    'ping -c 1 nosuch.example.net',
    'ping',
    'ps bogus',
    'pgrep nosuch',
    'pgrep',
    'sysctl nosuch.key',
    'sysctl -w vm.swappiness=1',
    'sudo sysctl vm.swappiness=bad',
    'systemctl is-active sshd chronyd NetworkManager',
    'systemctl is-enabled sshd chronyd NetworkManager',
  ];
  for (const cmd of exact) {
    it(cmd, () => {
      const r = find(all, cmd);
      const got = run(lab(), cmd);
      if (cmd === 'ip -4 route show') {
        // The containers' addresses are static; the lab's come from DHCP, as on a cloud VM.
        expect(got.out.map((l) => l.replace(/ proto dhcp src 10\.0\.0\.10/, ''))).toEqual(
          trim(r.out.map((l) => l.replace(' proto static', ''))),
        );
        return;
      }
      expect(got.out).toEqual(trim(r.out));
      expect(got.status).toBe(r.status);
    });
  }

  /** Commands whose first lines (headers) must match; the numbers under them are the machine's. */
  const headers: [string, number][] = [
    ['free', 1],
    ['free -h', 1],
    ['free -m', 1],
    ['free -w', 1],
    ['df -h', 1],
    ['ps', 1],
    ['ps aux', 1],
    ['ps -ef', 1],
    ['ps -o pid,user,cmd -C mongod', 1],
    ['ss -tlnp', 1],
    ['ss -tln', 1],
    ['sudo ss -tlnp', 1],
    ['cat /proc/self/limits', 1],
  ];
  for (const [cmd, n] of headers) {
    it(`${cmd}: header`, () => {
      expect(run(lab(), cmd).out.slice(0, n)).toEqual(trim(find(all, cmd).out.slice(0, n)));
    });
  }

  it('top -b -n 1: the summary labels and the column header', () => {
    const r = find(all, 'top -b -n 1').out;
    const got = run(lab(), 'top -b -n 1').out;
    const labels = (l: string) =>
      l
        .trimEnd()
        .replace(/[\d.]+/g, 'N')
        .replace(/ +/g, ' ')
        .replace(/users?/, 'user');
    expect(got.slice(0, 5).map(labels)).toEqual(r.slice(0, 5).map(labels));
    expect(got[6]).toBe(r[6]!.trimEnd());
  });

  it('ulimit -a: the labels bash prints', () => {
    const r = find(all, 'ulimit -a').out;
    const got = run(lab(), 'ulimit -a').out;
    const label = (l: string) => l.replace(/ \S+$/, '');
    expect(got.map(label)).toEqual(r.map(label));
  });

  it('w: the header, and a login row in the same columns', () => {
    // login.txt is the raw output of w, who, uptime and ps over ssh, not $-prefixed.
    const r = readFileSync(new URL('login.txt', dir), 'utf8').split('\n');
    const got = run(lab(), 'w').out;
    expect(got[1]).toBe(r[1]);
    const cols = (l: string) => [...l.matchAll(/\S+/g)].map((m) => m.index! + m[0].length);
    expect(cols(got[2]!).slice(0, 6)).toEqual(cols(r[2]!).slice(0, 6));
  });

  it('date: the en_US format', () => {
    const shape =
      /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) [A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d [AP]M UTC \d{4}$/;
    expect(find(all, 'date').out[0]).toMatch(shape);
    expect(run(lab(), 'date').out[0]).toMatch(shape);
  });

  it('uptime and uptime -p: the format', () => {
    const shape =
      /^ \d\d:\d\d:\d\d up (\d+ min|\d+:\d\d), {2}\d users?, {2}load average: \d\.\d\d, \d\.\d\d, \d\.\d\d$/;
    expect(find(all, 'uptime').out[0]).toMatch(shape);
    expect(run(lab(), 'uptime').out[0]).toMatch(shape);
    expect(run(lab(), 'uptime -p').out[0]).toMatch(/^up \d+ minutes?$/);
  });
});

describe('everyday commands: date, at the moment it was recorded', () => {
  // date +%s printed 1797781068 during the recording; the lab starts there, less the time one
  // line takes, and every date line must then print what the container printed.
  const runs = recording('system.txt');
  const at = Number(find(runs, 'date +%s').out[0]);
  const lab = () =>
    createPlayground({
      servers: [{ name: 'mongodb0', ip: '10.0.0.10', hostname: 'mongodb0.example.net' }],
      at: 0,
      start: at - SECONDS_PER_COMMAND,
    });
  for (const r of runs.filter((x) => /^date( |$)/.test(x.cmd))) {
    it(r.cmd, () => {
      const got = run(lab(), r.cmd);
      expect(got.out).toEqual(trim(r.out));
      expect(got.status).toBe(r.status);
    });
  }
});

describe('everyday commands: layout and order', () => {
  const runs = [...recording('files.txt'), ...recording('services.txt')];
  const names = (cmd: string) =>
    find(runs, cmd)
      .out.flatMap((l) => l.split(/\s+/))
      .filter(Boolean);
  for (const cmd of ['ls /', 'ls -a', 'ls -A', 'ls /etc/yum.repos.d', 'ls /proc/sys/vm']) {
    it(`${cmd}: GNU ls's columns at 80, with tabs`, () => {
      const want = find(runs, cmd).out;
      const got = columns([...names(cmd)].sort(collate)).map((l) => l.replace(/\n$/, ''));
      expect(got).toEqual(want);
    });
  }

  it('ls -l /var/lib/mongo: en_US collation (punctuation and case come last)', () => {
    const listed = find(runs, 'ls -l /var/lib/mongo')
      .out.slice(1)
      .map((l) => l.split(/\s+/).pop()!);
    expect([...listed].sort(collate)).toEqual(listed);
  });

  it('sort: en_US collation', () => {
    const r = recording('text.txt');
    const cmd = "printf 'b\\nA\\na\\nB\\n_c\\n10\\n9\\n.d\\nc d\\n' | sort";
    const want = find(r, cmd).out;
    expect([...want].reverse().sort(collate)).toEqual(want);
  });

  /** The rows ss printed, split as ss splits them, laid out again by the lab's ssRender. */
  const ssCases: [string, boolean][] = [
    ['ss -tlnp', true],
    ['ss -tln', false],
    ['sudo ss -tlnp', true],
    ['ss -ulnp', true],
  ];
  for (const [cmd, proc] of ssCases) {
    it(`${cmd}: iproute2's column widths`, () => {
      const want = find(recording('network.txt'), cmd).out;
      const rows = want.slice(1).map((l) => {
        const f = l.trim().split(/\s+/);
        const [local, peer] = [f[3]!, f[4]!];
        const cut = (a: string) => [
          a.slice(0, a.lastIndexOf(':') + 1),
          a.slice(a.lastIndexOf(':') + 1),
        ];
        return [
          f[0]!,
          f[1]!,
          f[2]!,
          ...cut(local),
          ...cut(peer),
          ...(proc ? [f[5] ? ' ' + f[5] : ''] : []),
        ];
      });
      const header = [
        'State',
        'Recv-Q',
        'Send-Q',
        'Local Address:',
        'Port',
        'Peer Address:',
        'Port',
        ...(proc ? ['Process'] : []),
      ];
      const align = header.map((h) => (h.endsWith('Address:') ? 'r' : 'l')) as ('l' | 'r')[];
      const delims = header.map((h, j) => (j === 0 || h === 'Port' || h === 'Process' ? '' : ' '));
      const got = ssRender(rows, header, align, delims).split('\n').slice(0, -1);
      expect(got).toEqual(want);
    });
  }
});
