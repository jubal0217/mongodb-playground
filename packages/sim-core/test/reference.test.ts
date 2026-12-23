import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createPlayground, exec } from '../src';
import type { ExecResult, Playground } from '../src';
import { GROUP, PASSWD, umaskFor } from '../src/image';
import { FILE_TEXT, GPG_KEY, PACKAGES, findPackage } from '../src/packages/catalog';
import { PLAYGROUNDS, START } from './playgrounds';

const dir = new URL('../fixtures/reference/', import.meta.url);
const ref = (name: string) => readFileSync(new URL(name, dir), 'utf8');
const sources = JSON.parse(ref('sources.json')) as {
  'ubi-9.8': { modes: Record<string, string> };
};

describe('reference samples (UBI 9.8)', () => {
  it('keeps the image users in order, adding only the cloud image ones after them', () => {
    expect(PASSWD.startsWith(ref('ubi-9.8/etc-passwd'))).toBe(true);
  });

  it('keeps every image group, with cloud-init adding cloud-user as the only new member', () => {
    const sim = new Map(
      GROUP.trim()
        .split('\n')
        .map((l) => [l.split(':')[0], l.split(':')]),
    );
    for (const line of ref('ubi-9.8/etc-group').trim().split('\n')) {
      const [name, x, gid, members] = line.split(':');
      const got = sim.get(name);
      expect(got?.slice(0, 3), name).toEqual([name, x, gid]);
      const added = got![3]!.split(',').filter((m) => m && !members!.split(',').includes(m));
      expect(
        added.every((m) => m === 'cloud-user'),
        name,
      ).toBe(true);
    }
  });

  it('gives the directories the image modes', () => {
    const fs = createPlayground({ servers: [{ name: 'mongodb0', ip: '10.0.0.10' }], start: START })
      .servers[0]!.fs;
    for (const [path, mode] of Object.entries(sources['ubi-9.8'].modes)) {
      expect(fs.dirs[path]?.mode.toString(8).padStart(4, '0'), path).toBe(mode);
    }
  });

  it('sets the umask the way pam_umask does with these login.defs values', () => {
    expect(ref('ubi-9.8/etc-pam.d-postlogin')).toMatch(/^session\s+optional\s+pam_umask\.so/m);
    expect(ref('ubi-9.8/etc-login.defs.excerpt')).toMatch(/^UMASK\s+022$/m);
    expect(ref('ubi-9.8/etc-login.defs.excerpt')).toMatch(/^USERGROUPS_ENAB yes$/m);
    expect(umaskFor('root')).toBe(0o022);
    expect(umaskFor('cloud-user')).toBe(0o002);
  });
});

function session(start: Playground, lines: string[]) {
  let pg = start;
  let text = '';
  let last: ExecResult | undefined;
  for (const l of lines) {
    last = exec(pg, l);
    pg = last.playground;
    text += last.output.map((o) => o.text).join('\n') + '\n';
  }
  return { text, last: last!, pg };
}

/** A printf-style format as a pattern: each %s, with or without a precision, stands for any text. */
const pattern = (fmt: string) =>
  new RegExp(
    fmt
      .split(/%(?:\.\d+)?s/)
      .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('.+'),
  );

describe('reference samples (OpenSSH, cloud-init, su)', () => {
  const laptop = () => PLAYGROUNDS['laptop-three-servers']!();

  it('prints the usage text from OpenSSH 9.9p1', () => {
    const { text } = session(laptop(), ['ssh']);
    expect(text.trimEnd()).toBe(ref('openssh-9.9p1/ssh-usage.txt').trimEnd());
  });

  it('prints every OpenSSH message it uses in the source format', () => {
    const { text } = session(laptop(), [
      'ssh nosuchname',
      'ssh 10.0.0.99',
      'ssh bob@10.0.0.10',
      'maybe',
      'yes',
      'ssh cloud-user@10.0.0.11',
      'no',
      'ssh cloud-user@10.0.0.10',
      'exit',
    ]);
    const formats = ref('openssh-9.9p1/strings.txt')
      .split('\n')
      .filter((l) => l && !l.startsWith('#'));
    for (const fmt of formats) expect(text, fmt).toMatch(pattern(fmt.trimEnd()));
  });

  it("answers root with cloud-init's forced command: the message, 10 seconds, exit 142", () => {
    const opts = ref('cloud-init-24.4/disable-user-opts.txt');
    const message = /echo '(.*?)';echo;sleep (\d+);exit (\d+)"/.exec(opts)!;
    const said = message[1]!
      .replaceAll('\\"', '"')
      .replace('$USER', 'cloud-user')
      .replace('$DISABLE_USER', 'root');
    const before = session(laptop(), ['ssh root@10.0.0.10']);
    const { text, last, pg } = session(before.pg, ['yes']);
    expect(text).toContain(`${said}\n\n`);
    expect(pg.laptop.shell.status).toBe(Number(message[3]));
    expect(pg.clock - before.pg.clock).toBeGreaterThanOrEqual(Number(message[2]));
    expect(last.playground.at).toBeNull();
  });

  it('asks for a password and fails the way su and PAM word it', () => {
    const [missing, prompt, failure] = ref('su/strings.txt')
      .split('\n')
      .filter((l) => l && !l.startsWith('#'));
    const start = PLAYGROUNDS['one-server']!();
    const asked = session(start, ['su -']);
    expect(asked.text.trimEnd()).toBe(prompt!.trimEnd());
    expect(asked.last.secret).toBe(true);
    expect(session(asked.pg, ['guess']).text).toContain(failure);
    expect(session(start, ['su - nobody2']).text).toMatch(pattern(missing!));
  });
});

describe("reference samples (MongoDB's packages, content/upstream)", () => {
  const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

  it('keeps the copied files byte for byte, as their sha256 says', () => {
    for (const [path, f] of Object.entries(FILE_TEXT)) expect(sha256(f.text), path).toBe(f.sha256);
  });

  it("still finds in MongoDB's scriptlets what the lab acts out", () => {
    const server = findPackage('mongodb-org-server')!;
    expect(server.scripts?.pre).toMatch(
      /useradd -M -r -g mongod -d \/var\/lib\/mongo -s \/bin\/false/,
    );
    expect(server.scripts?.post).toMatch(/systemctl enable mongod/);
    expect(server.scripts?.preun).toMatch(/systemctl disable mongod/);
  });

  it('installs the package files unchanged', () => {
    const repo = `printf '[mongodb-org-9.0]\\nname=MongoDB Repository\\nbaseurl=https://repo.mongodb.org/yum/redhat/9/mongodb-org/9.0/x86_64/\\ngpgcheck=1\\nenabled=1\\ngpgkey=https://pgp.mongodb.com/server-9.asc\\n' | sudo tee /etc/yum.repos.d/mongodb-org-9.0.repo`;
    const { pg } = session(PLAYGROUNDS['one-server']!(), [repo, 'sudo yum install -y mongodb-org']);
    for (const [path, f] of Object.entries(FILE_TEXT))
      expect(pg.servers[0]!.fs.files[path]?.content, path).toBe(f.text);
  });

  it('shows the key ID dnf prints: the last 8 hex digits of the fingerprint', () => {
    expect(GPG_KEY.keyId).toBe('0x' + GPG_KEY.fingerprint.replaceAll(' ', '').slice(-8));
  });

  it('sizes the transaction from the repository metadata', () => {
    const plan = PACKAGES.map((p) => [p.downloadSize, p.installedSize]);
    expect(plan.reduce((a, [d]) => a + d!, 0)).toBe(218_820_383);
    expect(plan.reduce((a, [, i]) => a + i!, 0)).toBe(981_393_828);
  });
});

describe('reference samples (systemd 252 on RHEL 9.8)', () => {
  const recorded = ['mongod-service.txt', 'mongod-failures.txt', 'polkit.txt', 'oneshot-unit.txt']
    .map((f) => ref(`systemd-252/${f}`))
    .join('\n');
  // polkit's own text for each action, from the policy file RHEL 9.8's systemd installs.
  const policy = ref('systemd-252/polkit-actions.txt')
    .trim()
    .split('\n')
    .flatMap((l) => {
      const [action, message] = l.split(' | ');
      return [`==== AUTHENTICATING FOR ${action} ====`, message!];
    });
  // What changes from run to run: times, PIDs, job IDs, the hostname, durations. Unit names
  // ending in .service or .timer become UNIT too, unless units is false.
  const normalize = (l: string, units = true) =>
    (units ? l.replace(/[\w@-]+\.(service|timer)\b/g, 'UNIT') : l)
      .replace(/^[A-Z][a-z]{2} \d\d \d\d:\d\d:\d\d \S+ /, 'TIME HOST ')
      .replace(/\[\d+\]/g, '[PID]')
      .replace(/since [A-Z][a-z]{2} \d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC; .*$/, 'since WHEN')
      .replace(/Duration: .*$/, 'Duration: SPAN')
      .replace(/(Process|Main PID): \d+/, '$1: PID')
      .replace(/job identifier is \d+/, 'job identifier is JOB')
      .trimEnd();
  const real = new Set([...recorded.split('\n'), ...policy].map((l) => normalize(l)));
  const whole = recorded
    .split('\n')
    .map((l) => normalize(l, false))
    .filter((l) => !l.includes('…'));
  // Lines a cgroup v2 VM prints that the recording couldn't show (sources.json, systemd-252).
  const cgroupV2 = /Consumed .* CPU time\.$|^ {5}Memory: |^ {8}CPU: |^ {5}CGroup: |^ {13}└─/;
  const transcripts = ['systemd-mongod', 'systemd-mistakes', 'systemd-thp', 'systemd-unit-files'];

  for (const t of transcripts) {
    it(`prints only lines systemd printed: ${t}`, () => {
      const text = readFileSync(new URL(`./transcripts/${t}.txt`, import.meta.url), 'utf8');
      const lines = text
        .split('\n')
        .filter(
          (l) =>
            /systemd\[1\]: |^ {5}(Loaded|Active): |^ {4}Process: |^ {3}Main PID: |^(Job for|See |Hint: |Warning: The unit|Unit \S+ could not|Failed to |Created symlink|Removed "|polkit-agent|====|Authentication is|Authenticating as)|^░░ /.test(
              l,
            ) && !cgroupV2.test(l),
        )
        // Not in the recording: the docs' THP unit enabled, a status after the start limit,
        // restarting a unit that doesn't exist, reloading mongod, and enable denied by polkit.
        // The reload pattern also drops the recorded daemon-reload warning, so that line goes
        // unchecked.
        .filter(
          (l) =>
            !/enable-transparent-huge-pages\.service; enabled|Result: start-limit-hit|reload|Failed to enable unit|Failed to restart/.test(
              l,
            ),
        )
        .map((l) => normalize(l, !l.includes('…')));
      // A line cut to 80 columns cuts elsewhere with a longer hostname: match its two ends.
      const seen = (l: string) => {
        if (real.has(l)) return true;
        if (!l.includes('…')) return false;
        const [pre, post] = l.split('…') as [string, string];
        // The tail of "Consumed ... CPU time.", which only a cgroup v2 machine prints.
        if (pre.includes('Consumed') || post === 'me.') return true;
        return whole.some((r) => r.startsWith(pre) && r.endsWith(post));
      };
      const missing = [...new Set(lines)].filter((l) => !seen(l));
      expect(missing).toEqual([]);
    });
  }
});

describe('reference samples (RHEL 9.8 dnf, the SELinux policy build)', () => {
  const run = (pg: Playground, ...lines: string[]): { pg: Playground; out: string } => {
    let out = '';
    for (const l of lines) {
      const r = exec(pg, l);
      pg = r.playground;
      out = r.output.map((x) => x.text.trimEnd()).join('\n');
    }
    return { pg, out };
  };
  const requests = [
    'git',
    'make',
    'checkpolicy',
    'policycoreutils',
    'selinux-policy-devel',
    'git+make',
    'git+make+checkpolicy+policycoreutils+selinux-policy-devel',
  ];
  for (const name of requests) {
    it(`prints dnf's table for: dnf install ${name.replaceAll('+', ' ')}`, () => {
      const { out } = run(
        PLAYGROUNDS['one-server']!(),
        `sudo dnf install ${name.replaceAll('+', ' ')}`,
      );
      const table = out
        .split('\n')
        .filter((l) => !/^Updating Subscription|^Last metadata|^Is this ok/.test(l))
        .join('\n')
        .trimEnd();
      expect(table).toBe(ref(`rhel-9.8-dnf/${name}.txt`).trimEnd());
    });
  }

  const docs = [
    'sudo yum install -y -q git make checkpolicy policycoreutils selinux-policy-devel',
    'git clone https://github.com/mongodb/mongodb-selinux',
    'cd mongodb-selinux',
  ];

  it('clones, builds and installs the policy with the recorded output', () => {
    const cloned = run(PLAYGROUNDS['one-server']!(), docs[0]!, docs[1]!);
    expect(cloned.out).toBe(
      "Cloning into 'mongodb-selinux'...\n" +
        ref('mongodb-selinux/git-clone.txt').split('\n').slice(1).join('\n').trimEnd(),
    );
    const built = run(cloned.pg, docs[2]!, 'make');
    expect(built.out).toBe(ref('mongodb-selinux/make.txt').trimEnd());
    // The recording ran with SELinux off, where restorecon -p skips its closing newline.
    const installed = run(built.pg, 'sudo make install');
    expect(installed.out.split('\n').filter(Boolean)).toEqual(
      ref('mongodb-selinux/sudo-make-install.txt').trimEnd().split('\n'),
    );
    const list = run(installed.pg, 'sudo semodule --list-modules=full');
    expect(list.out).toBe(ref('selinux-9.8/semodule-list-full-after-policy.txt').trimEnd());
  });

  it('fails the build as RHEL does without selinux-policy-devel', () => {
    const { out } = run(
      PLAYGROUNDS['one-server']!(),
      'sudo yum install -y -q git make',
      docs[1]!,
      docs[2]!,
      'make',
    );
    expect(out).toBe(ref('mongodb-selinux/make-without-selinux-policy-devel.txt').trimEnd());
  });

  it("lists the image's policy modules and keeps its /etc/selinux/config", () => {
    const { out } = run(PLAYGROUNDS['one-server']!(), 'sudo semodule --list-modules=full');
    expect(out).toBe(ref('selinux-9.8/semodule-list-full.txt').trimEnd());
    const pg = PLAYGROUNDS['one-server']!();
    expect(pg.servers[0]!.fs.files['/etc/selinux/config']!.content).toBe(
      ref('selinux-9.8/etc-selinux-config'),
    );
  });
});

describe("MongoDB's SELinux policy files (content/upstream)", () => {
  it('still match their sha256', async () => {
    const { default: policy } = await import('../../../content/upstream/mongodb-selinux.json');
    for (const [path, f] of Object.entries(policy.files)) {
      expect(createHash('sha256').update(f.text).digest('hex'), path).toBe(f.sha256);
    }
  });
});

describe('the recordings', () => {
  const dir = new URL('../fixtures/reference/', import.meta.url);
  const sources = JSON.parse(readFileSync(new URL('sources.json', dir), 'utf8')) as Record<
    string,
    { files?: string[] | Record<string, unknown> }
  >;
  const listed = (name: string) => {
    const files = sources[name]?.files ?? [];
    return (Array.isArray(files) ? files : Object.keys(files)).map((f) => f.split('/').pop());
  };
  for (const d of readdirSync(dir, { withFileTypes: true }).filter((x) => x.isDirectory())) {
    it(`sources.json lists every file in ${d.name}`, () => {
      expect([...listed(d.name)].sort()).toEqual(readdirSync(new URL(d.name, dir)).sort());
    });
  }
});
