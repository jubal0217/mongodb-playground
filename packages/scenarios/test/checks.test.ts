import { exec } from '@playground/sim-core';
import type { Playground } from '@playground/sim-core';
import { describe, expect, it } from 'vitest';
import {
  firewallAllows,
  goals,
  install,
  mongodStartedWith,
  nextHint,
  packageInstalled,
  repoConfigured,
  replicaSet,
  replSetHealthy,
  selinuxPolicyInstalled,
} from '../src';
import { begin, DOCMAP, typeOn } from './helpers';

const run = (pg: Playground, k: number, ...lines: string[]) =>
  lines.reduce((p, l) => typeOn(p, k, l), pg);

const repo = (opts: { baseurl?: string; enabled?: number; gpgcheck?: number; key?: string }) =>
  `printf '[mongodb-org-9.0]\\nname=MongoDB Repository\\nbaseurl=${opts.baseurl ?? 'https://repo.mongodb.org/yum/redhat/9/mongodb-org/9.0/$basearch/'}\\ngpgcheck=${opts.gpgcheck ?? 1}\\nenabled=${opts.enabled ?? 1}\\ngpgkey=${opts.key ?? 'https://pgp.mongodb.com/server-9.asc'}\\n' | sudo tee /etc/yum.repos.d/mongodb-org-9.0.repo > /dev/null`;

describe('checks: the repository', () => {
  const cases: [string, Parameters<typeof repo>[0], string][] = [
    [
      'RHEL 10 baseurl',
      { baseurl: 'https://repo.mongodb.org/yum/redhat/10/mongodb-org/9.0/$basearch/' },
      'rhel10',
    ],
    [
      '8.0 release',
      { baseurl: 'https://repo.mongodb.org/yum/redhat/9/mongodb-org/8.0/x86_64/' },
      'other-release',
    ],
    ['turned off', { enabled: 0 }, 'disabled'],
    ['no gpgcheck', { gpgcheck: 0 }, 'no-gpgcheck'],
    ['the 9.0 key name', { key: 'https://pgp.mongodb.com/server-9.0.asc' }, 'gpgkey'],
  ];
  for (const [name, opts, why] of cases) {
    it(`${name}: ${why}, and a hint about it`, () => {
      const pg = run(begin(install), 0, repo(opts));
      expect(repoConfigured(pg, 0)).toEqual({ ok: false, why });
      const h = nextHint(install, pg, DOCMAP)!;
      expect(h.step).toBe('configure-repository');
      expect(h.type).toEqual([DOCMAP.get('configure-repository')!.method!.command]);
    });
  }

  it('the page’s own file: ok', () => {
    expect(repoConfigured(run(begin(install), 0, repo({})), 0)).toEqual({ ok: true });
  });
});

describe('checks: packages and SELinux', () => {
  it('names the first missing package, and counts the image’s own', () => {
    const pg = begin(install);
    expect(packageInstalled('mongodb-org')(pg, 0)).toEqual({
      ok: false,
      why: 'missing:mongodb-org',
    });
    expect(packageInstalled('policycoreutils', 'checkpolicy')(pg, 0)).toEqual({ ok: true });
    expect(selinuxPolicyInstalled(pg, 0)).toEqual({ ok: false, why: 'not-installed' });
  });
});

describe('checks: the firewall and mongod', () => {
  /** The replica set's servers with names, hosts and the right config, mongod restarted. */
  function ready(): Playground {
    let pg = begin(replicaSet);
    for (const k of [0, 1, 2]) {
      pg = run(
        pg,
        k,
        `sudo hostnamectl set-hostname mongodb${k}.example.net`,
        "printf '10.0.0.10 mongodb0.example.net\\n10.0.0.11 mongodb1.example.net\\n10.0.0.12 mongodb2.example.net\\n' | sudo tee -a /etc/hosts > /dev/null",
        `sudo sed -i 's/^#replication:/replication:\\n   replSetName: "rs0"/' /etc/mongod.conf`,
        `sudo sed -i 's/bindIp: 127.0.0.1/bindIp: localhost,mongodb${k}.example.net/' /etc/mongod.conf`,
        'sudo systemctl restart mongod',
      );
    }
    return pg;
  }

  it('a rule added without --permanent passes now, and not after a reload', () => {
    let pg = ready();
    expect(firewallAllows(pg, 0, 1, 27017)).toEqual({ ok: false, why: 'blocked' });
    pg = run(pg, 1, 'sudo firewall-cmd --zone=public --add-port=27017/tcp');
    expect(firewallAllows(pg, 0, 1, 27017)).toEqual({ ok: false, why: 'runtime-only' });
    const h = nextHint(replicaSet, pg, DOCMAP)!;
    expect(h.server).toBe(0);
    pg = run(pg, 1, 'sudo firewall-cmd --permanent --zone=public --add-port=27017/tcp');
    expect(firewallAllows(pg, 0, 1, 27017)).toEqual({ ok: true });
  });

  it('a rule that rejects or drops counts as shut, though the client sees "refused"', () => {
    const rule = (action: string) =>
      `--zone=internal --add-rich-rule='rule family=ipv4 port port=27017 protocol=tcp ${action}'`;
    let pg = ready();
    for (const k of [0, 1, 2]) {
      pg = run(
        pg,
        k,
        'sudo firewall-cmd -q --permanent --zone=internal --add-source=10.0.0.0/24',
        'sudo firewall-cmd -q --permanent --zone=internal --add-port=27017/tcp',
        'sudo firewall-cmd -q --reload',
      );
    }
    expect(firewallAllows(pg, 0, 1, 27017)).toEqual({ ok: true });
    // In the running firewall only: a reload clears it.
    expect(firewallAllows(run(pg, 1, `sudo firewall-cmd ${rule('reject')}`), 0, 1, 27017)).toEqual({
      ok: false,
      why: 'blocked',
    });
    for (const action of ['reject', 'drop']) {
      const shut = run(
        pg,
        1,
        `sudo firewall-cmd -q --permanent ${rule(action)}`,
        'sudo firewall-cmd -q --reload',
      );
      expect(firewallAllows(shut, 0, 1, 27017)).toEqual({ ok: false, why: 'denied' });
    }
    // What each leaves behind is what its hint takes out, or shows when the lab can't say which.
    for (const [lines, first] of [
      [[`--permanent ${rule('reject')}`], /--permanent --zone=internal --remove-rich-rule='rule /],
      [['--panic-on'], /--panic-off$/],
      [
        [
          '--permanent --direct --add-rule ipv4 filter INPUT 0 -p tcp --dport 27017 -j DROP',
          '--reload',
        ],
        /--direct --get-all-rules$/,
      ],
    ] as const) {
      // Another user's shell has no sudo, which mustn't matter to the check.
      const shut = run(pg, 1, ...lines.map((l) => `sudo firewall-cmd ${l}`), 'sudo -u mongod -s');
      expect(firewallAllows(shut, 0, 1, 27017)).toEqual({ ok: false, why: 'denied' });
      const h = nextHint(replicaSet, shut, DOCMAP)!;
      expect(h).toMatchObject({ step: 'firewall', server: 1 });
      expect(h.type[0]).toMatch(first);
      const after = run(shut, 1, 'exit', ...h.type);
      expect(firewallAllows(after, 0, 1, 27017).ok).toBe(!first.test('--direct --get-all-rules'));
    }
  });

  it('mongod: stopped, then running with old settings, then with the new ones', () => {
    let pg = begin(replicaSet);
    pg = run(pg, 0, 'sudo systemctl stop mongod');
    expect(mongodStartedWith(pg, 0)).toEqual({ ok: false, why: 'not-running' });
    pg = run(pg, 0, 'sudo systemctl start mongod');
    expect(mongodStartedWith(pg, 0)).toEqual({ ok: true });
    pg = run(
      pg,
      0,
      `sudo sed -i 's/^#replication:/replication:\\n   replSetName: "rs0"/' /etc/mongod.conf`,
    );
    expect(mongodStartedWith(pg, 0, { replSetName: 'rs0' })).toEqual({
      ok: false,
      why: 'old-config',
    });
    expect(mongodStartedWith(pg, 0, { replSetName: 'rs1' })).toEqual({ ok: false, why: 'missing' });
    pg = run(pg, 0, 'sudo systemctl restart mongod');
    expect(mongodStartedWith(pg, 0, { replSetName: 'rs0' })).toEqual({ ok: true });
  });

  it('replSetHealthy: not initiated, then electing, then a primary and two secondaries', () => {
    let pg = ready();
    for (const k of [0, 1, 2]) {
      pg = run(
        pg,
        k,
        'sudo firewall-cmd -q --permanent --zone=internal --add-source=10.0.0.0/24',
        'sudo firewall-cmd -q --permanent --zone=internal --add-port=27017/tcp',
        'sudo firewall-cmd -q --reload',
      );
    }
    expect(replSetHealthy(pg, 'rs0', 3)).toEqual({ ok: false, why: 'not-initiated' });
    pg = run(
      pg,
      0,
      'mongosh --quiet',
      'rs.initiate( { _id : "rs0", members: [ { _id: 0, host: "mongodb0.example.net:27017" }, { _id: 1, host: "mongodb1.example.net:27017" }, { _id: 2, host: "mongodb2.example.net:27017" } ] })',
    );
    expect(replSetHealthy(pg, 'rs0', 3)).toEqual({ ok: false, why: 'no-primary' });
    pg = exec(exec(pg, '').playground, '').playground;
    expect(replSetHealthy(pg, 'rs0', 3)).toEqual({ ok: true });
    expect(replSetHealthy(pg, 'rs0', 4)).toEqual({ ok: false, why: 'members' });
  });
});

describe('hints: questions come first', () => {
  it('dnf waiting for y', () => {
    const pg = run(begin(install), 0, repo({}), 'sudo yum install mongodb-org');
    expect(nextHint(install, pg, DOCMAP)).toMatchObject({ step: 'answer-dnf', type: ['y'] });
  });

  it('dnf waiting to remove packages: n, not y', () => {
    const pg = run(
      begin(install),
      0,
      repo({}),
      'sudo yum install -y -q mongodb-org',
      'sudo yum remove mongodb-org',
    );
    const h = nextHint(install, pg, DOCMAP)!;
    expect(h).toMatchObject({ step: 'answer-dnf', type: ['n'] });
    expect(h.text).toMatch(/^dnf lists what it will remove/);
  });

  it('cp asking before it replaces a file', () => {
    const pg = run(begin(install), 0, 'echo 1 > a', 'echo 2 > b', 'cp -i a b');
    expect(nextHint(install, pg, DOCMAP)).toMatchObject({ step: 'answer-overwrite', type: ['n'] });
  });

  it('ssh asking on the laptop, where no server has the terminal', () => {
    const left = run(begin(install), 0, 'exit');
    expect(left.at).toBeNull();
    const step = nextHint(install, left, DOCMAP)!;
    expect(step.server).toBe(0);
    expect(step.text).toMatch(/^On mongodb0: /);
    const pg = exec(left, 'ssh cloud-user@10.0.0.10').playground;
    expect(nextHint(install, pg, DOCMAP)).toMatchObject({ step: 'answer-hostkey', server: null });
  });

  it('rm asking about a write-protected file', () => {
    const pg = run(begin(install), 0, 'rm /etc/hosts');
    expect(nextHint(install, pg, DOCMAP)).toMatchObject({ step: 'answer-rm', type: ['n'] });
  });

  it('a polkit password prompt', () => {
    const pg = run(
      begin(install),
      0,
      repo({}),
      'sudo yum install -y -q mongodb-org',
      'systemctl start mongod',
    );
    expect(nextHint(install, pg, DOCMAP)).toMatchObject({ step: 'answer', type: [''] });
  });

  it('a step in mongosh while bash is open starts mongosh first, and the other way round', () => {
    let pg = begin(install);
    pg = run(
      pg,
      0,
      repo({}),
      'sudo yum install -y -q mongodb-org',
      'mongod --version',
      'sudo systemctl start mongod',
      'systemctl status mongod',
      'mongosh --quiet',
      'exit',
    );
    const h = nextHint(install, pg, DOCMAP)!;
    expect(h).toMatchObject({
      step: 'check-server-status',
      type: ['mongosh', ...DOCMAP.get('check-server-status')!.exact!.trim().split('\n')],
    });
    // mongod --version not typed yet, with mongosh open: the hint leaves mongosh first.
    let early = run(
      begin(install),
      0,
      repo({}),
      'sudo yum install -y -q mongodb-org',
      'sudo systemctl start mongod',
      'mongosh --quiet',
    );
    const back = nextHint(install, early, DOCMAP)!;
    expect(back).toMatchObject({ step: 'verify-installation', type: ['exit', 'mongod --version'] });
    expect(back.text).toMatch(/^Leave mongosh with exit first\./);
    early = run(early, 0, ...back.type);
    expect(nextHint(install, early, DOCMAP)!.step).not.toBe('verify-installation');
  });
});

describe('progress', () => {
  it.each([
    ['mongod --version', 'verify-installation'],
    ['/usr/bin/mongod --version', 'verify-installation'],
    ['sudo systemctl start mongod && systemctl status mongod.service', 'verify-mongod-running'],
    ['cd; sudo /usr/sbin/getenforce', 'selinux-enforcement'],
  ])('counts %s', (line, step) => {
    const installed = run(begin(install), 0, repo({}), 'sudo yum install -y -q mongodb-org');
    const status = (p: Playground) => goals(install, p).find((g) => g.step === step)!.status;
    expect(status(run(installed, 0, 'mongod --versions', 'echo getenforce'))).toBe('todo');
    expect(status(run(installed, 0, line))).toBe('done');
  });

  it('keeps what was typed in a root shell after it exits', () => {
    const pg = run(
      begin(install),
      0,
      repo({}),
      'sudo -i',
      'yum install -y -q mongodb-org',
      'getenforce',
      'mongod --version',
      'systemctl start mongod',
      'systemctl status mongod',
      'mongosh --quiet',
      'exit',
    );
    const done = (p: Playground) =>
      goals(install, p)
        .filter((g) => g.status === 'done')
        .map((g) => g.step);
    expect(done(pg)).toEqual(
      expect.arrayContaining([
        'selinux-enforcement',
        'verify-installation',
        'verify-mongod-running',
        'connect',
      ]),
    );
    expect(done(run(pg, 0, 'exit'))).toEqual(done(pg));
  });
});

describe('hints for mistakes: commands from the doc map', () => {
  it('a wrong /etc/hosts line, and bindIp without localhost', () => {
    let pg = begin(replicaSet);
    for (const k of [0, 1, 2])
      pg = run(pg, k, `sudo hostnamectl set-hostname mongodb${k}.example.net`);
    pg = run(
      pg,
      0,
      "printf '10.0.0.99 mongodb1.example.net\\n' | sudo tee -a /etc/hosts > /dev/null",
    );
    const h = nextHint(replicaSet, pg, DOCMAP)!;
    expect(h).toMatchObject({ step: 'name-resolution', server: 0 });
    expect(h.type[0]).toBe("sudo sed -i '/ mongodb1\\.example\\.net/d' /etc/hosts");
    for (const line of h.type) pg = run(pg, 0, line);
    expect(nextHint(replicaSet, pg, DOCMAP)).toMatchObject({ step: 'name-resolution', server: 1 });
  });

  it('bindIp without localhost gets the doc map’s reset, for this member', () => {
    let pg = begin(replicaSet);
    const fw = [
      'sudo firewall-cmd -q --permanent --zone=internal --add-source=10.0.0.0/24',
      'sudo firewall-cmd -q --permanent --zone=internal --add-port=27017/tcp',
      'sudo firewall-cmd -q --reload',
    ];
    for (const k of [0, 1, 2]) {
      pg = run(
        pg,
        k,
        `sudo hostnamectl set-hostname mongodb${k}.example.net`,
        "printf '10.0.0.10 mongodb0.example.net\\n10.0.0.11 mongodb1.example.net\\n10.0.0.12 mongodb2.example.net\\n' | sudo tee -a /etc/hosts > /dev/null",
        ...fw,
        `sudo sed -i 's/^#replication:/replication:\\n   replSetName: "rs0"/' /etc/mongod.conf`,
      );
    }
    pg = run(
      pg,
      0,
      "sudo sed -i 's/bindIp: 127.0.0.1/bindIp: mongodb0.example.net/' /etc/mongod.conf",
    );
    const h = nextHint(replicaSet, pg, DOCMAP)!;
    expect(h).toMatchObject({
      step: 'bind-ip',
      server: 0,
      type: [
        "sudo sed -i 's/bindIp: [^ ]*/bindIp: localhost,mongodb0.example.net/' /etc/mongod.conf",
      ],
    });
  });
});
