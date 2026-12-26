import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { exec, queries } from '../src';
import type { Playground } from '../src';
import { afterReload } from '../src/firewalld/daemon';
import { normalRich } from '../src/firewalld/rich';
import { USAGE } from '../src/firewalld/usage';
import { connect } from '../src/net';
import upstream from '../../../content/upstream/firewalld.json';
import { PLAYGROUNDS, START } from './playgrounds';

/**
 * firewalld 1.3.4 on RHEL 9.8, recorded in containers with NetworkManager owning eth0
 * (fixtures/reference/firewalld-1.3.4). The recordings other than connections.txt,
 * reload-timeout-bug.txt and rich-destination.txt are replayed on a lab server, and their output
 * and exit codes must come out the same.
 */

const dir = new URL('../fixtures/reference/', import.meta.url);
const ref = (name: string) => readFileSync(new URL(name, dir), 'utf8');

interface Block {
  cmd: string;
  out: string;
  exit: number;
}

/** A recording's `### $ command`, its output, `### exit N` blocks. */
function blocks(text: string): Block[] {
  const out: Block[] = [];
  const re = /^### \$ (.*)\n([\s\S]*?)^### exit (\d+)$/gm;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    out.push({ cmd: m[1]!, out: m[2]!.replace(/\n$/, ''), exit: Number(m[3]) });
  }
  return out;
}

class Lab {
  t = 0;
  constructor(public pg: Playground) {}
  run(line: string, pause = 0): string {
    this.t += pause;
    const r = exec(this.pg, line, START + 120 + this.t);
    this.pg = r.playground;
    return r.output.map((o) => o.text).join('\n');
  }
  /** The command's output and exit code, as the recording prints them. */
  check(cmd: string): { out: string; exit: number } {
    const text = this.run(`${cmd}; echo "### exit $?"`);
    const m = /\n?### exit (\d+)$/.exec(text)!;
    return { out: text.slice(0, m.index), exit: Number(m[1]) };
  }
}

/**
 * Commands that are run but not compared, mostly because their output depends on the recording
 * machine. The containers ran with SELinux off, so id shows no context.
 */
const NOT_COMPARED =
  /^(systemctl|journalctl|ls |time |cat \/var\/log|grep |su - cloud-user -c 'id')/;

/**
 * firewalld returns a zone's runtime rich rules from a Python set, so their order differs from
 * one firewalld process to the next; the lab keeps the order they were added in.
 */
const SET_ORDER = /--list-rich-rules|--list-all$|--zone=\S+ --list-all$/;
const rulesSorted = (out: string) => {
  const lines = out.split('\n');
  const at = lines.findIndex((l) => l.startsWith('  rich rules:'));
  if (at >= 0) return [...lines.slice(0, at + 1), ...lines.slice(at + 1).sort()].join('\n');
  return [...lines].sort().join('\n');
};

/** The recording ran `su - cloud-user -c '...'`; the lab's user types the command itself. */
const notRoot = /^su - cloud-user -c '(.*)'$/;

interface ReplayOpts {
  skip?: number[];
  pauses?: Record<number, number>;
  /** Commands the recording script ran before a block without recording them. */
  before?: Record<number, string[]>;
}

function replay(lab: Lab, fixture: string, opts: ReplayOpts = {}) {
  blocks(ref(`firewalld-1.3.4/${fixture}`)).forEach((b, k) => {
    if (opts.pauses?.[k]) lab.t += opts.pauses[k];
    for (const c of opts.before?.[k] ?? []) lab.run(c, 2);
    if (NOT_COMPARED.test(b.cmd) || opts.skip?.includes(k)) {
      lab.run(b.cmd.replace(/^time /, ''));
      return;
    }
    const user = notRoot.exec(b.cmd);
    if (user) lab.run('exit');
    const got = lab.check(user ? user[1]! : b.cmd);
    if (user) lab.run('sudo -i');
    const norm = SET_ORDER.test(b.cmd) ? rulesSorted : (x: string) => x;
    expect({ cmd: b.cmd, out: norm(got.out), exit: got.exit }).toEqual({
      cmd: b.cmd,
      out: norm(b.out),
      exit: b.exit,
    });
  });
}

const asRoot = (start: string) => {
  const lab = new Lab(PLAYGROUNDS[start]!());
  lab.run('sudo -i');
  return lab;
};

describe('firewalld 1.3.4: recorded sessions replayed', () => {
  it('the golden path, then the mistakes, on one server', () => {
    const lab = asRoot('three-servers-firewalld');
    lab.run('systemctl stop firewalld');
    replay(lab, 'golden-path.txt');
    replay(lab, 'mistakes.txt');
  });

  it('rich rules, timeouts, direct rules and policies, through the reload bug', () => {
    const lab = asRoot('three-servers-firewalld');
    // A rule added with --timeout=3 is gone four seconds later.
    const blocksList = blocks(ref('firewalld-1.3.4/rich-timeout-direct.txt'));
    const second = blocksList
      .map((b, k) => (b.cmd === 'firewall-cmd --list-ports' ? k : -1))
      .filter((k) => k >= 0)[1]!;
    replay(lab, 'rich-timeout-direct.txt', {
      // --help is compared on its own; after the reload bug a failed permanent update leaves
      // firewalld's in-memory zone and policy objects half emptied, which the lab doesn't copy.
      skip: [
        0,
        1,
        blocksList.length - 1,
        blocksList.findIndex((b) => b.cmd === 'firewall-cmd --permanent --delete-policy=mongo-in'),
      ],
      pauses: { [second]: 4 },
    });
  });

  it('policies, zone targets and the default zone', () => {
    const lab = asRoot('three-servers-firewalld');
    // What the session before it left in the permanent configuration.
    for (const c of [
      'firewall-cmd --permanent --add-rich-rule=\'rule family="ipv4" source address="10.0.0.0/24" port port="27017" protocol="tcp" accept\'',
      'firewall-cmd --permanent --direct --add-rule ipv4 filter INPUT 0 -p tcp --dport 27017 -j ACCEPT',
      'firewall-cmd --permanent --new-policy=mongo-in',
      'firewall-cmd --permanent --policy=mongo-in --add-ingress-zone=internal',
      'firewall-cmd --permanent --policy=mongo-in --add-egress-zone=HOST',
      'firewall-cmd --permanent --policy=mongo-in --add-port=27017/tcp',
      'firewall-cmd --permanent --policy=mongo-in --set-target=ACCEPT',
      'firewall-cmd --permanent --policy=mongo-in --set-priority=-100',
    ]) {
      lab.run(c);
    }
    const list = blocks(ref('firewalld-1.3.4/policies-targets.txt'));
    const at = (cmd: string) => list.findIndex((b) => b.cmd === cmd);
    // The script restarted firewalld before each part; the next-to-last block lists files that
    // the recording before it left behind.
    replay(lab, 'policies-targets.txt', {
      skip: [list.length - 2],
      before: {
        0: ['systemctl restart firewalld'],
        [at(
          `firewall-cmd --add-rich-rule='rule family="ipv4" source address="10.0.0.50" accept' --timeout=30`,
        )]: ['systemctl restart firewalld'],
        [at('firewall-cmd --policy=mongo-in --list-all')]: ['systemctl restart firewalld'],
      },
    });
  });

  it("cloud-user without sudo: polkit's info actions only", () => {
    const lab = asRoot('three-servers-firewalld');
    // The container's cloud-user had no sudo rule; cloud-init gives the lab's one sudo without
    // a password, as on the KVM image.
    const list = blocks(ref('firewalld-1.3.4/not-root.txt'));
    replay(lab, 'not-root.txt', { skip: [list.findIndex((b) => b.cmd.includes('sudo -n true'))] });
  });

  it('prints the recorded --help', () => {
    const b = blocks(ref('firewalld-1.3.4/rich-timeout-direct.txt'))[0]!;
    expect(b.cmd).toBe('firewall-cmd --help');
    expect(USAGE).toBe(b.out + '\n');
  });

  it('enables, disables and reloads firewalld.service as systemd 252 does', () => {
    const lab = asRoot('three-servers-firewalld');
    for (const b of blocks(ref('firewalld-1.3.4/unit.txt'))) {
      const got = lab.check(b.cmd);
      if (/^systemctl (enable|disable|reload|restart)|is-enabled/.test(b.cmd)) {
        expect({ cmd: b.cmd, out: got.out, exit: got.exit }).toEqual({
          cmd: b.cmd,
          out: b.out,
          exit: b.exit,
        });
      }
    }
  });

  it('writes the zone file firewalld wrote', () => {
    const golden = ref('firewalld-1.3.4/golden-path.txt');
    const xml = blocks(golden).find((b) => b.cmd === 'cat /etc/firewalld/zones/internal.xml')!;
    const lab = asRoot('three-servers-firewalld');
    lab.run('firewall-cmd --permanent --zone=internal --add-source=10.0.0.0/24');
    lab.run('firewall-cmd --permanent --zone=internal --add-port=27017/tcp');
    expect(lab.run('cat /etc/firewalld/zones/internal.xml')).toBe(xml.out);
  });
});

describe('firewalld 1.3.4: dnf install on the KVM image', () => {
  it('prints the recorded table and transaction', () => {
    const lab = new Lab(PLAYGROUNDS['one-server']!());
    const out = lab
      .run('sudo dnf install -y firewalld')
      .split('\n')
      .map((l) => l.trimEnd());
    const want = ref('rhel-9.8-dnf/install-firewalld-y.txt')
      .split('\n')
      .map((l) => l.trimEnd());
    // Download speeds and times are the machine's; the lab's are illustrative.
    const steady = (lines: string[]) =>
      lines
        .filter((l) => !/^(Updating Subscription|Last metadata)/.test(l))
        .map((l) => (/^\(\d+\/\d+\): |^Total /.test(l) ? l.slice(0, 40) : l))
        .join('\n')
        .trim();
    expect(steady(out)).toBe(steady(want));
  });
});

describe('firewalld 1.3.4: rich rules in their normal form', () => {
  const lines = ref('firewalld-1.3.4/rich-timeout-direct.txt');
  it('stores the rules as firewalld listed them', () => {
    const listed = blocks(lines).find((b) => b.cmd === 'firewall-cmd --list-rich-rules')!;
    for (const input of [
      'rule family=ipv4 source address=10.0.0.11 port port=27017 protocol=tcp reject',
      'rule family="ipv4" source address="10.0.0.12" service name="mongodb" drop',
      'rule priority="-10" family="ipv4" source address="10.0.0.13" reject type="icmp-admin-prohibited"',
      'rule family="ipv4" source address="10.0.0.0/24" port port="27017" protocol="tcp" log prefix="mongo " level="info" limit value="1/m" accept',
    ]) {
      expect(listed.out.split('\n')).toContain(normalRich(input));
    }
  });
});

describe('firewalld 1.3.4: what a connection meets', () => {
  // The outcomes recorded between two containers (connections.txt), from mongodb0 to mongodb1,
  // whose mongod listens on 10.0.0.11:27017.
  const setup = () => {
    const lab = new Lab(PLAYGROUNDS['laptop-three-servers-firewalld']!());
    lab.run('ssh -o StrictHostKeyChecking=accept-new cloud-user@10.0.0.11');
    lab.run('sudo -i');
    return lab;
  };
  const pgOf = (lab: Lab) => lab.pg;
  const to = (pg: Playground, port: number) => connect(pg, pg.servers[0]!, pg.servers[1]!, port);
  const recorded = ref('firewalld-1.3.4/connections.txt');

  it('records the outcomes the lab gives', () => {
    expect(recorded).toContain('MongoServerSelectionError: connect EHOSTUNREACH 10.0.0.11:27017');
    expect(recorded).toContain('MongoNetworkError: connect ECONNREFUSED 10.0.0.11:27017');
    expect(recorded).toContain(
      'MongoServerSelectionError: Server selection timed out after 30000 ms',
    );
    expect(recorded).toContain(
      'ssh: connect to host mongodb1.example.net port 22: No route to host',
    );
    expect(recorded).toContain(
      'ssh: connect to host mongodb1.example.net port 22: Connection timed out',
    );
  });

  it('rejects with host-prohibited until the internal zone opens the port', () => {
    const lab = setup();
    const pg = pgOf(lab);
    expect(to(pg, 22)).toBe('ok');
    expect(to(pg, 27017)).toBe('no-route');
    lab.run('firewall-cmd --add-port=27017/tcp');
    expect(to(lab.pg, 27017)).toBe('refused');
    lab.run('firewall-cmd --remove-port=27017/tcp');
    lab.run('firewall-cmd --zone=internal --add-source=10.0.0.0/24');
    expect(to(lab.pg, 27017)).toBe('no-route');
    lab.run('firewall-cmd --add-port=27017/tcp');
    // The source puts the connection in internal, so public's port doesn't count.
    expect(to(lab.pg, 27017)).toBe('no-route');
    lab.run('firewall-cmd --zone=internal --add-port=27017/tcp');
    // Open, but nothing listens yet: mongod isn't installed on the lab's server.
    expect(to(lab.pg, 27017)).toBe('refused');
  });

  it('matches the destination of a rich rule, as recorded', () => {
    const lab = setup();
    const outcomes = {
      open: 'ok',
      'No route to host': 'no-route',
      'Connection refused': 'refused',
    };
    for (const b of blocks(ref('firewalld-1.3.4/rich-destination.txt'))) {
      if (b.cmd.startsWith('firewall-cmd')) lab.run(b.cmd);
      else {
        const said = b.out.split('\n')[0]!.split(': ').at(-1) as keyof typeof outcomes;
        expect(to(lab.pg, 22)).toBe(outcomes[said]);
      }
    }
  });

  it('follows rich rules, targets, direct rules, policies and panic mode', () => {
    const lab = setup();
    lab.run('firewall-cmd --zone=internal --add-source=10.0.0.0/24');
    lab.run('firewall-cmd --zone=internal --remove-service=ssh');
    expect(to(lab.pg, 22)).toBe('no-route');
    lab.run('firewall-cmd --zone=internal --add-service=ssh');
    lab.run(
      `firewall-cmd --zone=internal --add-rich-rule='rule family=ipv4 source address=10.0.0.10 port port=22 protocol=tcp reject'`,
    );
    expect(to(lab.pg, 22)).toBe('refused');
    lab.run(
      `firewall-cmd --zone=internal --remove-rich-rule='rule family=ipv4 source address=10.0.0.10 port port=22 protocol=tcp reject'`,
    );
    lab.run(
      `firewall-cmd --zone=internal --add-rich-rule='rule family=ipv4 source address=10.0.0.10 port port=22 protocol=tcp drop'`,
    );
    expect(to(lab.pg, 22)).toBe('timeout');
    lab.run(
      `firewall-cmd --zone=internal --remove-rich-rule='rule family=ipv4 source address=10.0.0.10 port port=22 protocol=tcp drop'`,
    );
    lab.run(
      'firewall-cmd --direct --add-rule ipv4 filter INPUT 0 -s 10.0.0.10 -p tcp --dport 22 -j DROP',
    );
    expect(to(lab.pg, 22)).toBe('timeout');
    lab.run('firewall-cmd --direct --remove-rules ipv4 filter INPUT');
    lab.run('firewall-cmd --zone=internal --remove-service=ssh');
    lab.run('firewall-cmd --direct --add-rule ipv4 filter INPUT 0 -p tcp --dport 22 -j ACCEPT');
    // A direct ACCEPT doesn't get past firewalld's own reject.
    expect(to(lab.pg, 22)).toBe('no-route');
    lab.run('firewall-cmd --direct --remove-rules ipv4 filter INPUT');
    lab.run('firewall-cmd --permanent --zone=internal --add-source=10.0.0.0/24');
    lab.run('firewall-cmd --permanent --zone=internal --remove-service=ssh');
    lab.run('firewall-cmd --permanent --new-policy=ssh-in');
    lab.run('firewall-cmd --permanent --policy=ssh-in --add-ingress-zone=internal');
    lab.run('firewall-cmd --permanent --policy=ssh-in --add-egress-zone=HOST');
    lab.run('firewall-cmd --permanent --policy=ssh-in --add-service=ssh');
    lab.run('firewall-cmd --reload');
    expect(to(lab.pg, 22)).toBe('ok');
    lab.run('firewall-cmd --panic-on');
    expect(to(lab.pg, 22)).toBe('timeout');
  });
});

describe('firewalld 1.3.4: what a reload would bring', () => {
  it('is what the reload then loads, and asking changes nothing', () => {
    const lab = new Lab(PLAYGROUNDS['three-servers-firewalld']!());
    lab.run('sudo firewall-cmd --permanent --zone=internal --add-source=10.0.0.0/24');
    lab.run('sudo firewall-cmd --permanent --zone=internal --add-port=27017/tcp');
    lab.run('sudo firewall-cmd --zone=public --add-port=9999/tcp');
    const before = JSON.stringify(lab.pg);
    const zones = queries.zonesAfterReload(lab.pg, 0);
    expect(zones.internal).toEqual({ sources: ['10.0.0.0/24'], ports: ['27017/tcp'] });
    expect(zones.public!.ports).toEqual([]);
    expect(queries.zoneAfterReload(lab.pg, 1, 0)).toBe('internal');
    const after = afterReload(lab.pg.servers[0]!);
    expect(JSON.stringify(lab.pg)).toBe(before);
    lab.run('sudo firewall-cmd --reload');
    expect(after).toEqual(lab.pg.servers[0]!.firewalld);
  });
});

describe('firewalld 1.3.4: where the data comes from', () => {
  it('lists every recording in sources.json', () => {
    const sources = JSON.parse(ref('sources.json')) as Record<string, { files: string[] }>;
    const files = readdirSync(new URL('firewalld-1.3.4/', dir)).sort();
    expect([...sources['firewalld-1.3.4']!.files].sort()).toEqual(files);
    expect(sources['rhel-9.8-dnf']!.files).toContain('install-firewalld-y.txt');
  });

  it("keeps the package's files byte for byte, as their sha256 says", () => {
    for (const [path, f] of Object.entries(upstream.files)) {
      expect(createHash('sha256').update(f.text).digest('hex'), path).toBe(f.sha256);
    }
  });
});
