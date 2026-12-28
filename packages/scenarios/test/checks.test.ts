import { exec, focusServer } from '@playground/sim-core';
import type { Playground } from '@playground/sim-core';
import { describe, expect, it } from 'vitest';
import type { Scenario } from '../src';
import {
  finished,
  firewallAllows,
  goals,
  inOrder,
  install,
  mongodStartedWith,
  nextGoal,
  nextHint,
  packageInstalled,
  repoConfigured,
  replicaSet,
  replSetHealthy,
  scenarios,
  selinuxPolicyInstalled,
  stepCommands,
} from '../src';
import { begin, DOCMAP, follow, typeOn, walk } from './helpers';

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
    // mongodb0's firewall is still closed too, but the terminal is on mongodb1.
    expect(nextHint(replicaSet, pg, DOCMAP)).toMatchObject({ step: 'firewall', server: 1 });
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
  const first = (pg: Playground) => nextHint(install, pg, DOCMAP)!.first;
  const asks = (type: string) => ({ kind: 'question', type });

  it('dnf waiting for y, for the step it belongs to', () => {
    const pg = run(begin(install), 0, repo({}), 'sudo yum install mongodb-org');
    expect(nextHint(install, pg, DOCMAP)).toMatchObject({
      step: 'install-mongodb',
      first: asks('y'),
    });
  });

  it('dnf waiting to remove packages: n, not y', () => {
    const pg = run(
      begin(install),
      0,
      repo({}),
      'sudo yum install -y -q mongodb-org',
      'sudo yum remove mongodb-org',
    );
    expect(first(pg)).toMatchObject(asks('n'));
    expect(first(pg)!.text).toMatch(/^dnf lists what it will remove/);
  });

  it('cp asking before it replaces a file', () => {
    const pg = run(begin(install), 0, 'echo 1 > a', 'echo 2 > b', 'cp -i a b');
    expect(first(pg)).toMatchObject(asks('n'));
  });

  it('ssh asking on the laptop, where no server has the terminal', () => {
    const left = run(begin(install), 0, 'exit');
    expect(left.at).toBeNull();
    expect(nextHint(install, left, DOCMAP)).toMatchObject({
      server: 0,
      first: { kind: 'server', type: 'ssh cloud-user@10.0.0.10' },
    });
    expect(first(left)!.text).toContain('Log in to mongodb0 again');
    expect(first(exec(left, 'ssh cloud-user@10.0.0.10').playground)).toMatchObject(asks('yes'));
  });

  it('rm asking about a write-protected file', () => {
    expect(first(run(begin(install), 0, 'rm /etc/hosts'))).toMatchObject(asks('n'));
  });

  it('a command that isn’t finished, in bash and in mongosh', () => {
    const open = run(begin(install), 0, "echo 'one");
    expect(first(open)).toMatchObject({ kind: 'question', type: null });
    expect(first(run(open, 0, "two'"))).toBeNull();
    const pg = run(begin(replicaSet), 0, 'mongosh --quiet', 'rs.initiate({');
    expect(nextHint(replicaSet, pg, DOCMAP)!.first!.text).toMatch(/isn't finished/);
  });

  it('a polkit password prompt', () => {
    const pg = run(
      begin(install),
      0,
      repo({}),
      'sudo yum install -y -q mongodb-org',
      'systemctl start mongod',
    );
    expect(first(pg)).toMatchObject(asks(''));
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
      first: { kind: 'mongosh', type: 'mongosh' },
      type: DOCMAP.get('check-server-status')!.exact!.trim().split('\n'),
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
    expect(back).toMatchObject({ step: 'verify-installation', type: ['mongod --version'] });
    expect(back.first).toMatchObject({ kind: 'exit', type: 'exit' });
    early = follow(early, back);
    expect(nextHint(install, early, DOCMAP)!.step).not.toBe('verify-installation');
  });
});

describe('the next step', () => {
  const at = (pg: Playground, opts = {}) => {
    const g = nextGoal(replicaSet, pg, opts)!;
    return `${g.step}@${g.server}`;
  };

  it('stays on the server the terminal is on until its setup is done', () => {
    let pg = begin(replicaSet);
    expect(at(pg)).toBe('set-hostname@0');
    pg = run(pg, 0, 'sudo hostnamectl set-hostname mongodb0.example.net');
    expect(at(pg)).toBe('name-resolution@0');
    expect(at(focusServer(pg, 2))).toBe('set-hostname@2');
    const { hints } = walk(replicaSet);
    const servers = hints.map((h) => h.server);
    expect(servers.filter((k, i) => i > 0 && k !== servers[i - 1])).toHaveLength(5);
  });

  it('goes back to a server whose setup came undone before it tests the connections', () => {
    let pg = begin(replicaSet);
    while (!at(pg).startsWith('test-connections')) {
      pg = follow(pg, nextHint(replicaSet, pg, DOCMAP)!);
    }
    pg = run(pg, 1, 'sudo systemctl stop mongod', 'cd');
    expect(at(focusServer(pg, 0))).toBe('restart@1');
  });

  it('is the order of a lab without mistakes', () => {
    for (const sc of scenarios) {
      const seen = walk(sc).hints.map((h) => `${h.step}@${h.server}`);
      const order = inOrder(sc).map((g) => `${g.step}@${g.server}`);
      // The package turns the service on at boot, and the tests start on the last server set up.
      const skipped = order.filter((g) => !seen.includes(g));
      expect(skipped).toEqual(sc.id === 'install' ? ['enable-on-boot@0'] : []);
      const setup = (g: string) => !g.startsWith('test-connections');
      expect([...new Set(seen)].filter(setup)).toEqual(
        order.filter((g) => setup(g) && !skipped.includes(g)),
      );
    }
  });

  it('leaves optional steps out, unless asked', () => {
    const pg = run(begin(install), 0, repo({}), 'sudo yum install -y -q mongodb-org');
    expect(nextGoal(install, pg)!.step).toBe('verify-installation');
    expect(nextGoal(install, pg, { optional: true })!.step).toBe('selinux-prerequisites');
  });
});

describe('what a step’s card shows', () => {
  const shown = (sc: Scenario, id: string, k = 0) =>
    stepCommands(
      sc.steps.find((s) => s.id === id)!,
      DOCMAP,
      k,
    );

  it('has the member’s own name, and both other members to test', () => {
    expect(shown(replicaSet, 'set-hostname', 2)).toEqual([
      { text: 'sudo hostnamectl set-hostname mongodb2.example.net', docs: 'rs-set-hostname' },
    ]);
    expect(shown(replicaSet, 'test-connections', 1).map((c) => c.text)).toEqual([
      'mongosh --host mongodb0.example.net --port 27017',
      'mongosh --host mongodb2.example.net --port 27017',
    ]);
  });

  it('keeps a command that goes over two lines in one piece', () => {
    const [install1, ...rest] = shown(install, 'selinux-prerequisites');
    expect(rest).toEqual([]);
    expect(install1!.text.split('\n')).toHaveLength(2);
    expect(shown(install, 'selinux-build').map((c) => c.text)).toEqual([
      'cd mongodb-selinux',
      'make',
    ]);
  });

  it('is where the hints point, on a lab without mistakes', () => {
    for (const sc of scenarios) {
      for (const { step, server, type } of walk(sc, { optional: true }).hints) {
        // Each test connection ends with exit.
        const own = type.filter((l) => l !== 'exit');
        const cards = shown(sc, step, server).map((c) => c.text);
        expect(cards, `${sc.id}: ${step}`).toEqual(expect.arrayContaining(own));
      }
    }
  });
});

describe('progress', () => {
  it('counts a command only when it worked', () => {
    const status = (p: Playground, step: string) =>
      goals(install, p).find((g) => g.step === step)!.status;
    let pg = run(begin(install), 0, 'mongod --version', repo({}));
    pg = run(pg, 0, 'sudo yum install -y -q mongodb-org', 'mongosh');
    expect(status(pg, 'verify-installation')).toBe('todo');
    expect(status(pg, 'connect')).toBe('todo');
    pg = run(pg, 0, 'mongosh --nodb --quiet', 'db.runCommand({serverStatus: 1})', 'exit');
    expect(status(pg, 'connect')).toBe('todo');
    expect(status(pg, 'check-server-status')).toBe('todo');
    pg = run(pg, 0, 'sudo systemctl start mongod', 'mongosh --quiet');
    expect(status(pg, 'connect')).toBe('done');
    expect(status(run(pg, 0, 'db.serverStatu('), 'check-server-status')).toBe('todo');
    expect(status(run(pg, 0, 'db.serverStatus()'), 'check-server-status')).toBe('done');
  });

  it.each(['systemctl status -l mongod', 'systemctl --no-pager -n 20 status mongod.service'])(
    'counts %s',
    (line) => {
      let pg = run(begin(install), 0, repo({}), 'sudo yum install -y -q mongodb-org');
      pg = run(pg, 0, 'sudo systemctl start mongod', line);
      const goal = goals(install, pg).find((g) => g.step === 'verify-mongod-running');
      expect(goal!.status).toBe('done');
    },
  );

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
    pg = run(
      pg,
      0,
      'sudo hostnamectl set-hostname mongodb0.example.net',
      "printf '10.0.0.99 mongodb1.example.net\\n' | sudo tee -a /etc/hosts > /dev/null",
    );
    const h = nextHint(replicaSet, pg, DOCMAP)!;
    expect(h).toMatchObject({ step: 'name-resolution', server: 0 });
    expect(h.type[0]).toBe("sudo sed -i '/ mongodb1\\.example\\.net/d' /etc/hosts");
    pg = follow(pg, h);
    expect(nextHint(replicaSet, pg, DOCMAP)).toMatchObject({ step: 'firewall', server: 0 });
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

  it('names what is left of the firewall step, one command at a time', () => {
    let pg = begin(replicaSet);
    const left = () => {
      const h = nextHint(replicaSet, pg, DOCMAP)!;
      return h.step === 'firewall' ? h.type : [];
    };
    while (!left().length) pg = follow(pg, nextHint(replicaSet, pg, DOCMAP)!);
    const [source, port, reload] = left();
    pg = run(pg, 0, source!);
    expect(left()).toEqual([port, reload]);
    pg = run(pg, 0, port!);
    expect(left()).toEqual([reload]);
    pg = run(pg, 0, reload!);
    expect(left()).toEqual([]);
  });

  /** A mistake on mongodb0, the step whose hint has to undo it, and how the hint starts. */
  const FW = 'sudo firewall-cmd --permanent';
  const CONF = '/etc/mongod.conf';
  const MISTAKES: [name: string, step: string, text: RegExp, lines: string[]][] = [
    [
      'the subnet in another zone',
      'firewall',
      /in the home zone here/,
      [`${FW} --zone=home --add-source=10.0.0.0/24`],
    ],
    [
      'a member in a zone that comes first',
      'firewall',
      /^The drop zone here/,
      [
        `${FW} --zone=drop --add-source=10.0.0.11`,
        `${FW} --zone=internal --add-source=10.0.0.0/24`,
      ],
    ],
    [
      'rules in the running firewall only',
      'firewall',
      /running firewall only/,
      [
        'sudo firewall-cmd --zone=internal --add-source=10.0.0.0/24',
        'sudo firewall-cmd --zone=internal --add-port=27017/tcp',
      ],
    ],
    [
      'another name for the set',
      'replica-set-name',
      /another name/,
      [`sudo sed -i 's/^#replication:/replication:\\n  replSetName: "rs1"/' ${CONF}`],
    ],
    [
      'replication without a name',
      'replica-set-name',
      /without a name/,
      [`sudo sed -i 's/^#replication:/replication:\\n  oplogSizeMB: 990/' ${CONF}`],
    ],
    [
      'no replication section',
      'replica-set-name',
      /no replication section/,
      [`sudo sed -i '/^#replication:/d' ${CONF}`],
    ],
    [
      'another member’s name in bindIp',
      'bind-ip',
      /own name/,
      [`sudo sed -i 's/bindIp: 127.0.0.1/bindIp: localhost,mongodb1.example.net/' ${CONF}`],
    ],
    ['no bindIp line', 'bind-ip', /no bindIp line/, [`sudo sed -i '/bindIp:/d' ${CONF}`]],
    [
      '/etc/hosts written without -a',
      'name-resolution',
      /add them to this server's/,
      ["echo '10.0.0.10 mongodb0.example.net' | sudo tee /etc/hosts"],
    ],
    [
      'mongod.conf written with only the lines the docs show',
      'restart',
      /brings back the original/,
      [
        `printf 'replication:\\n   replSetName: "rs0"\\nnet:\\n   bindIp: localhost,mongodb0.example.net\\n' | sudo tee ${CONF}`,
      ],
    ],
    [
      'replication uncommented, with nothing under it',
      'replica-set-name',
      /without a name/,
      [`sudo sed -i 's/^#replication:/replication:/' ${CONF}`],
    ],
    [
      'a second replication section',
      'replica-set-name',
      /has a mistake that stops mongod/,
      [
        `sudo sed -i 's/^#replication:/replication:\\n  replSetName: "rs0"/' ${CONF}`,
        `printf 'replication:\\n  replSetName: rs0\\n' | sudo tee -a ${CONF}`,
      ],
    ],
    ['no mongod.conf', 'replica-set-name', /^mongod\.conf is gone/, [`sudo rm ${CONF}`]],
    [
      'another port',
      'restart',
      /has port 27018/,
      [`sudo sed -i 's/port: 27017/port: 27018/' ${CONF}`],
    ],
    [
      'the package removed',
      'replica-set-name',
      /isn't installed here any more/,
      ['sudo yum remove -y -q mongodb-org-server'],
    ],
    [
      'no net section',
      'bind-ip',
      /no bindIp line/,
      [`sudo sed -i -e '/^net:/d' -e '/port:/d' -e '/bindIp:/d' ${CONF}`],
    ],
  ];
  for (const [name, step, text, lines] of MISTAKES) {
    it(`${name}: a hint about it, and the hints still finish the lab`, () => {
      const { pg, hints } = walk(replicaSet, { from: run(begin(replicaSet), 0, ...lines) });
      expect(finished(replicaSet, pg)).toBe(true);
      const own = hints.filter((h) => h.step === step && h.server === 0).map((h) => h.text);
      expect(
        own.some((t) => text.test(t)),
        own.join('\n'),
      ).toBe(true);
      expect(hints.length).toBeLessThan(45);
    });
  }

  it.each([
    ['a port that is no number', "sudo sed -i 's/port: 27017/port: abc/' /etc/mongod.conf"],
    ['another port', "sudo sed -i 's/port: 27017/port: 27018/' /etc/mongod.conf"],
    ['a file that is no YAML', 'echo x | sudo tee /etc/mongod.conf'],
    ['a data directory mongod may not write to', 'sudo chown -R root /var/lib/mongo'],
  ])('install: %s, and the hints still finish the lab', (_, line) => {
    const from = run(begin(install), 0, repo({}), 'sudo yum install -y -q mongodb-org', line);
    const { pg, hints } = walk(install, { from });
    expect(finished(install, pg)).toBe(true);
    expect(hints.length).toBeLessThan(15);
  });

  it('a start that failed is only the reason until its cause is changed', () => {
    let pg = run(begin(install), 0, repo({}), 'sudo yum install -y -q mongodb-org');
    pg = run(pg, 0, "sudo sed -i 's/port: 27017/port: abc/' /etc/mongod.conf");
    pg = run(pg, 0, 'sudo systemctl start mongod');
    expect(mongodStartedWith(pg, 0)).toEqual({ ok: false, why: 'failed' });
    pg = run(pg, 0, "sudo sed -i 's/port: abc/port: 27017/' /etc/mongod.conf");
    expect(mongodStartedWith(pg, 0)).toEqual({ ok: false, why: 'not-running' });
  });

  it('rs.initiate() without the members: adds them, or says to start again', () => {
    let pg = begin(replicaSet);
    let h = nextHint(replicaSet, pg, DOCMAP)!;
    while (h.step !== 'initiate') {
      pg = follow(pg, h);
      h = nextHint(replicaSet, pg, DOCMAP)!;
    }
    const alone = run(pg, 0, 'rs.initiate()');
    expect(nextHint(replicaSet, alone, DOCMAP)!.type).toEqual([
      'rs.add( { host: "mongodb1.example.net:27017" } )',
      'rs.add( { host: "mongodb2.example.net:27017" } )',
    ]);
    expect(finished(replicaSet, walk(replicaSet, { from: alone }).pg)).toBe(true);
    const byAddress = run(
      pg,
      0,
      'rs.initiate({_id: "rs0", members: [{_id: 0, host: "10.0.0.10:27017"}]})',
    );
    expect(nextHint(replicaSet, byAddress, DOCMAP)).toMatchObject({ type: [], first: null });
    expect(nextHint(replicaSet, byAddress, DOCMAP)!.text).toMatch(/Press Reset/);
  });

  it('rs.initiate() on another member: the hint goes there to add the others', () => {
    let pg = begin(replicaSet);
    let h = nextHint(replicaSet, pg, DOCMAP)!;
    while (h.step !== 'connect') {
      pg = follow(pg, h);
      h = nextHint(replicaSet, pg, DOCMAP)!;
    }
    pg = run(pg, 1, 'exit', 'mongosh --quiet', 'rs.initiate()', 'exit');
    pg = run(pg, 0, 'exit', 'mongosh --quiet');
    expect(nextHint(replicaSet, pg, DOCMAP)).toMatchObject({
      step: 'initiate',
      server: 0,
      on: 1,
      first: { kind: 'server', text: expect.stringContaining('mongodb1') },
    });
    expect(finished(replicaSet, walk(replicaSet, { from: pg }).pg)).toBe(true);
  });

  it.each([
    ['cloned with sudo', ['sudo git clone https://github.com/mongodb/mongodb-selinux']],
    [
      'cloned in a root shell',
      ['sudo -i', 'git clone https://github.com/mongodb/mongodb-selinux', 'exit'],
    ],
  ])('the SELinux policy %s: the hints still build and apply it', (_, lines) => {
    let from = run(begin(install), 0, repo({}), 'sudo yum install -y -q mongodb-org');
    from = run(from, 0, 'sudo dnf install -y -q git make selinux-policy-devel', ...lines);
    const { pg } = walk(install, { from, optional: true, limit: 40 });
    expect(selinuxPolicyInstalled(pg, 0)).toEqual({ ok: true });
  });

  it('mongosh on mongodb0 that is connected to another member is left first', () => {
    let pg = begin(replicaSet);
    let h = nextHint(replicaSet, pg, DOCMAP)!;
    while (h.step !== 'connect') {
      pg = follow(pg, h);
      h = nextHint(replicaSet, pg, DOCMAP)!;
    }
    pg = run(pg, 0, 'exit', 'mongosh --quiet --host mongodb1.example.net');
    expect(nextHint(replicaSet, pg, DOCMAP)).toMatchObject({
      step: 'connect',
      first: { kind: 'exit' },
      type: ['mongosh'],
    });
  });

  it('says what the finished lab built', () => {
    expect(install.proof(walk(install).pg)).toBe('mongod 9.0.9, listening on 127.0.0.1:27017');
    expect(replicaSet.proof(walk(replicaSet).pg)).toMatch(
      /^rs0: mongodb0 is PRIMARY, mongodb1 and mongodb2 are SECONDARY$/,
    );
  });
});
