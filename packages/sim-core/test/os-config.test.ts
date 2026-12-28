import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import upstream from '../../../content/upstream/tuned.json';
import { exec, focusServer, prompt } from '../src';
import type { Playground } from '../src';
import { PLAYGROUNDS } from './playgrounds';

const run = (pg: Playground, ...lines: string[]) =>
  lines.reduce((p, l) => exec(p, l).playground, pg);
const shown = (pg: Playground, line: string) =>
  exec(pg, line)
    .output.map((l) => l.text)
    .join('\n');
const standalone = () => PLAYGROUNDS.standalone!();

describe('TuneD', () => {
  it("has the package's files as they were published", () => {
    for (const [path, { text, sha256 }] of Object.entries(upstream.files)) {
      expect(createHash('sha256').update(text).digest('hex'), path).toBe(sha256);
      expect(standalone().servers[0]!.fs.files[path]?.content).toBe(text);
    }
  });

  it('answers as TuneD 2.27 did', () => {
    const recorded = readFileSync(
      new URL('../fixtures/reference/rhel-9.8-os-config/tuned.txt', import.meta.url),
      'utf8',
    );
    let pg = run(standalone(), 'sudo -i');
    let compared = 0;
    for (const block of recorded.split(/^\$ /m).slice(1)) {
      const [line = '', ...rest] = block.split('\n');
      const output = rest.filter((l) => !l.startsWith('### exit')).join('\n');
      // The package list, TuneD's log, the host's disk and another user's shell aren't the lab's.
      if (/^(rpm|grep|cat|su) /.test(line)) continue;
      const r = exec(pg, line);
      pg = r.playground;
      const got = r.output
        .map((l) => l.text)
        .join('\n')
        .trimEnd();
      expect(got, line).toBe(output.trimEnd());
      compared++;
    }
    expect(compared).toBe(25);
  });

  it("puts back what a profile changed, and leaves sysctl's own files to win", () => {
    const pg = run(
      standalone(),
      'sudo mkdir /etc/tuned/a /etc/tuned/b',
      "printf '[main]\\ninclude=virtual-guest\\n[sysctl]\\nvm.swappiness=5\\nvm.max_map_count=>70000\\n[sysfs]\\n/sys/kernel/mm/transparent_hugepage/khugepaged/max_ptes_none=0\\n[vm]\\ntransparent_hugepage.defrag=never\\ndirty_background_bytes=7%%\\n[vm.other]\\ntype=vm\\nuname_regex=aarch64\\ntransparent_hugepages=never\\n' | sudo tee /etc/tuned/a/tuned.conf",
      'sudo tuned-adm profile a',
    );
    const values = (p: Playground) =>
      shown(
        p,
        'cat /proc/sys/vm/swappiness /proc/sys/vm/max_map_count /sys/kernel/mm/transparent_hugepage/khugepaged/max_ptes_none /sys/kernel/mm/transparent_hugepage/defrag /sys/kernel/mm/transparent_hugepage/enabled /proc/sys/vm/dirty_background_ratio',
      ).split('\n');
    expect(values(pg)).toEqual([
      '5',
      '70000',
      '0',
      'always defer defer+madvise madvise [never]',
      '[always] madvise never',
      '7',
    ]);
    const back = run(pg, 'sudo tuned-adm profile virtual-guest');
    expect(values(back)).toEqual([
      '30',
      '65530',
      '511',
      'always defer defer+madvise [madvise] never',
      '[always] madvise never',
      '10',
    ]);
    const both = run(back, 'echo vm.swappiness=3 | sudo tee /etc/sysctl.d/50-own.conf');
    expect(values(run(both, 'sudo tuned-adm profile a'))[0]).toBe('3');
    const alone =
      "sudo sed -i 's/^reapply_sysctl = 1/reapply_sysctl = 0/' /etc/tuned/tuned-main.conf";
    expect(values(run(both, alone, 'sudo tuned-adm profile a'))[0]).toBe('5');
  });

  it('works on a lab saved before the server had its files', () => {
    const pg = standalone();
    const { files } = pg.servers[0]!.fs;
    for (const path of Object.keys(files)) if (/tuned|\/sys\/block/.test(path)) delete files[path];
    expect(shown(pg, 'tuned-adm active')).toBe('Current active profile: virtual-guest');
    expect(shown(pg, 'sudo blockdev --getra /dev/vda')).toBe('256');
    const back = run(pg, 'sudo reboot', 'ssh cloud-user@10.0.0.10');
    expect(shown(back, 'systemctl is-active mongod')).toBe('active');
  });
});

describe('a restart of a server', () => {
  it('forgets what was only in memory', () => {
    const before = run(
      PLAYGROUNDS['three-servers-replset-ready']!(),
      'sudo setenforce 0',
      'sudo sysctl -w net.ipv4.tcp_keepalive_time=120',
      'sudo firewall-cmd --add-port=9999/tcp',
      'sudo firewall-cmd --permanent --add-port=8888/tcp',
      'x=1',
      'cd /etc',
    );
    const pg = run(before, 'sudo reboot');
    expect(prompt(pg)).toBe('you@laptop:~$ ');
    const back = run(pg, 'ssh cloud-user@10.0.0.10');
    expect(prompt(back)).toBe('[cloud-user@mongodb0 ~]$ ');
    expect(shown(back, 'getenforce')).toBe('Enforcing');
    expect(shown(back, 'sysctl -n net.ipv4.tcp_keepalive_time')).toBe('7200');
    expect(shown(back, 'sudo firewall-cmd --list-ports')).toBe('8888/tcp');
    expect(shown(back, 'echo "[$x]"')).toBe('[]');
    expect(shown(back, 'sudo journalctl -u firewalld')).not.toContain('Stopping');
    // The other servers stay as they are.
    expect(back.servers[1]).toEqual(before.servers[1]);
  });

  it('starts only what is enabled, and keeps the data', () => {
    const pg = run(
      standalone(),
      `mongosh --quiet --eval 'db.a.insertOne({ n: 1 })'`,
      'sudo systemctl disable mongod',
      'sudo reboot',
      'ssh cloud-user@10.0.0.10',
    );
    expect(shown(pg, 'systemctl is-active mongod')).toBe('inactive');
    const started = run(pg, 'sudo systemctl start mongod');
    expect(shown(started, `mongosh --quiet --eval 'db.a.countDocuments()'`)).toBe('1');
  });

  it("brings a replica set's member back, after another one took over", () => {
    let pg = run(
      PLAYGROUNDS['three-servers-replset-ready']!(),
      'mongosh --quiet',
      'rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "mongodb0.example.net:27017" }, { _id: 1, host: "mongodb1.example.net:27017" }, { _id: 2, host: "mongodb2.example.net:27017" }] })',
      'sleep(20000)',
      'exit',
    );
    expect(pg.replsets!.rs0!.primary).toBe(0);
    pg = run(pg, 'sudo reboot');
    expect(pg.replsets!.rs0!.primary).toBeGreaterThan(0);
    pg = run(focusServer(pg, 1), 'sleep 30');
    expect(pg.servers.map((sv) => sv.repl!.state).sort()).toEqual([
      'PRIMARY',
      'SECONDARY',
      'SECONDARY',
    ]);
  });
});
