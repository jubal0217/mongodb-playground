import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { catchUp, exec, prompt } from '../src';
import type { Playground } from '../src';
import { PLAYGROUNDS, START } from './playgrounds';

/**
 * mongod 9.0.9 replica sets on RHEL 9.8, recorded between three containers
 * (fixtures/reference/replset-9.0.9). The sessions ran one after another on the same servers, at
 * the times their steps give; each is replayed in the lab at those times and must print the same
 * lines (the fixtures hold whole lines; the 80-column terminal wrapped them). IDs, timestamps,
 * dates, uptimes and other counters may differ.
 */

const dir = new URL('../fixtures/reference/replset-9.0.9/', import.meta.url);
const ref = (name: string) => readFileSync(new URL(name, dir), 'utf8');

/** Tabs as the terminal showed them, at every 8 columns. */
function untab(raw: string): string {
  let line = '';
  for (const ch of raw) line += ch === '\t' ? ' '.repeat(8 - (line.length % 8)) : ch;
  return line;
}

const mask = (line: string) =>
  line
    .replace(/[0-9a-f]{24}/g, '<id>')
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}(Z|\+00:00)/g, '<date>')
    .replace(/Timestamp\(\{ t: \d+, i: \d+ \}\)/g, 'Timestamp(<ts>)')
    .replace(
      /\w{3} \w{3} \d\d \d{4} \d\d:\d\d:\d\d GMT\+0000 \(Coordinated Universal Time\)/g,
      '<jsdate>',
    )
    .replace(/'\d+ secs \(\d+ hrs\)'/g, "'<n> secs'")
    .replace(/'[\d.]+ MB'/g, "'<n> MB'")
    .replace(/(connectionId|uptime): \d+/g, '$1: <n>')
    .replace(/counter: Long\('\d+'\)/g, "counter: Long('<n>')");

/** The containers' own open-files limit, which a RHEL VM's mongod.service doesn't hit. */
const CONTAINER_ONLY = /Soft rlimits for open file descriptors too low/;

const HOSTS =
  '10.0.0.10 mongodb0.example.net\n10.0.0.11 mongodb1.example.net\n10.0.0.12 mongodb2.example.net\n';
const REPO =
  "printf '[mongodb-org-9.0]\\nname=MongoDB Repository\\nbaseurl=https://repo.mongodb.org/yum/redhat/9/mongodb-org/9.0/x86_64/\\ngpgcheck=1\\nenabled=1\\ngpgkey=https://pgp.mongodb.com/server-9.asc\\n' | sudo tee /etc/yum.repos.d/mongodb-org-9.0.repo > /dev/null";

class Lab {
  /** Seconds since the lab started. */
  t = 600;
  screen: string[] = [];
  constructor(public pg: Playground) {}
  private run(line: string): string[] {
    const r = exec(this.pg, line, START + this.t);
    this.pg = r.playground;
    return r.output.map((o) => o.text);
  }
  /** The prompt as the terminal drew it when the last command ended. */
  shown: string | null = null;
  type(line: string): void {
    const p = this.shown ?? prompt(this.pg);
    this.screen.push(p + line, ...this.run(line));
    this.shown = prompt(this.pg);
  }
  /** Another terminal on server k: an open mongosh session there stays as it is. */
  on(k: number, line: string): void {
    const at = this.pg.at;
    const open = this.pg.servers[k]!.mongosh;
    delete this.pg.servers[k]!.mongosh;
    this.pg.at = k;
    this.run(line);
    this.pg.at = at;
    if (open) this.pg.servers[k]!.mongosh = open;
  }
  conf(k: number, fn: (s: string) => string): void {
    const f = this.pg.servers[k]!.fs.files['/etc/mongod.conf']!;
    f.content = fn(f.content);
  }
  /** The recording script's setup.sh: firewall, set name, bindIp, then mongod. */
  setup(k: number, fw: string, repl: string, bind: string, act: string): void {
    const verb = fw === 'on' ? 'add' : 'remove';
    this.on(k, `sudo firewall-cmd -q --permanent --zone=internal --${verb}-source=10.0.0.0/24`);
    this.on(k, `sudo firewall-cmd -q --permanent --zone=internal --${verb}-port=27017/tcp`);
    this.on(k, 'sudo firewall-cmd -q --reload');
    this.conf(k, () => this.shipped);
    if (bind === 'host')
      this.conf(k, (s) =>
        s.replace('bindIp: 127.0.0.1', `bindIp: localhost,mongodb${k}.example.net`),
      );
    if (repl !== 'none')
      this.conf(k, (s) => s.replace('#replication:', `replication:\n  replSetName: "${repl}"`));
    if (act !== 'keep') this.on(k, `sudo systemctl ${act} mongod`);
  }
  shipped = '';
}

function recordingLab(): Lab {
  const lab = new Lab(PLAYGROUNDS['three-servers-firewalld']!());
  for (const k of [0, 1, 2]) {
    lab.on(k, REPO);
    lab.on(k, 'sudo yum install -y -q mongodb-org');
    const sv = lab.pg.servers[k]!;
    sv.fs.files['/etc/hosts']!.content += HOSTS;
    sv.fs.files['/sys/kernel/mm/transparent_hugepage/enabled']!.content =
      'always [madvise] never\n';
  }
  lab.shipped = lab.pg.servers[0]!.fs.files['/etc/mongod.conf']!.content;
  for (const k of [0, 1, 2]) lab.setup(k, 'on', 'rs0', 'host', 'start');
  return lab;
}

function step(lab: Lab, base: number, line: string): void {
  const m = /^@([\d.]+) (.*)$/.exec(line);
  if (!m) return;
  lab.t = Math.max(lab.t, base + Number(m[1]));
  const s = m[2]!;
  if (s.startsWith('> ')) {
    lab.type(s.slice(2));
    return;
  }
  const b = /^! mongodb(\d): (.*)$/.exec(s)!;
  const k = Number(b[1]);
  const cmd = b[2]!;
  const setup = /^bash \/s\/setup\.sh (\S+) (\S+) (\S+) (\S+)$/.exec(cmd);
  if (setup) return lab.setup(k, setup[1]!, setup[2]!, setup[3]!, setup[4]!);
  const asUser = /^\(as cloud-user\) (.*)$/.exec(cmd);
  if (asUser) return lab.on(k, asUser[1]!.replace(/'rs\.stepDown\(\)'/, "'rs.stepDown()'"));
  for (const part of cmd.split(' && ')) lab.on(k, `sudo ${part}`);
}

function replay(lab: Lab, name: string): { got: string[]; want: string[] } {
  const steps = ref(`${name}.steps`).split('\n').filter(Boolean);
  const at = Number(/^# typed on mongodb(\d)/.exec(steps[0]!)![1]);
  lab.pg.at = at;
  lab.screen = [];
  lab.shown = null;
  const base = lab.t + 60;
  for (const s of steps) step(lab, base, s);
  const clean = (lines: string[]) => lines.filter((l) => !CONTAINER_ONLY.test(l)).map(mask);
  return {
    got: clean(lab.screen.map((l) => untab(l).trimEnd())),
    want: clean(ref(`${name}.txt`).replace(/\n$/, '').split('\n')),
  };
}

describe('replica sets: recorded sessions replayed', () => {
  const lab = recordingLab();
  for (const name of [
    'initiate-failures',
    'golden-path',
    'failover',
    'step-down-freeze',
    'reconfig-add-remove',
    'lost-majority',
    'member-unreachable',
    'status-on-secondary',
    'status-after-step-down',
  ]) {
    it(name, () => {
      const { got, want } = replay(lab, name);
      expect(got.join('\n')).toBe(want.join('\n'));
    });
  }
});

describe('replica sets: a set of one', () => {
  it('has a primary as soon as rs.initiate() returns, as recorded', () => {
    const { got, want } = replay(recordingLab(), 'initiate-alone');
    expect(got.join('\n')).toBe(want.join('\n'));
  });

  it('elects itself again after a restart', () => {
    let pg = PLAYGROUNDS['three-servers-replset-ready']!();
    const lines = ['mongosh --quiet', 'rs.initiate()', 'exit', 'sudo systemctl restart mongod'];
    for (const line of [...lines, 'mongosh --quiet', '']) pg = exec(pg, line).playground;
    expect(prompt(pg)).toBe('rs0 [direct: primary] test> ');
  });
});

describe('replica sets: members named by IP address', () => {
  it('has a primary and two secondaries, also after a restart, as recorded', () => {
    const recorded = [...ref('initiate-by-address.txt').matchAll(/'(10\S+) ([A-Z]+)'/g)];
    const members = recorded.map((m, k) => `{ _id: ${k}, host: "${m[1]}" }`).join(', ');
    let pg = PLAYGROUNDS['three-servers-replset-ready']!();
    const type = (line: string) => {
      const r = exec(pg, line);
      pg = r.playground;
      return r.output.map((l) => l.text).join('\n');
    };
    type('mongosh --quiet');
    expect(type(`rs.initiate( { _id: "rs0", members: [ ${members} ] } )`)).toContain('ok: 1');
    pg = catchUp(pg, pg.start + pg.clock + 12);
    const states = [...type('rs.status()').matchAll(/name: '(\S+)'|stateStr: '(\S+)'/g)];
    expect(states.map((m) => m[1] ?? m[2])).toEqual(recorded.flatMap((m) => [m[1], m[2]]));
    type('exit');
    type('sudo systemctl restart mongod');
    expect(type('systemctl status mongod')).toContain('active (running)');
  });
});

describe('replica sets: lines in mongod.log', () => {
  /** A line up to its message: severity, component, ID and context, padded as mongod does. */
  const head = (line: string) => /"s":".*?"msg"/.exec(line)?.[0].replace(/"ctx":"[^"]*"/, '');
  it('pads the fields as the recorded lines do', () => {
    const recorded = new Set(
      ref('replication-log-lines.txt')
        .trim()
        .split('\n')
        .map((l) => head(l.split('\t')[1]!)),
    );
    let pg = PLAYGROUNDS['three-servers-replset-ready']!();
    for (const line of ['mongosh --quiet', 'rs.initiate()', 'sleep(20000)', 'exit'])
      pg = exec(pg, line).playground;
    const log = pg.servers[0]!.fs.files['/var/log/mongodb/mongod.log']!.content;
    const ours = log
      .split('\n')
      .filter((l) => /"c":"(REPL|ELECTION)"/.test(l))
      .map(head);
    // Lines from mongod's start aren't in this recording.
    const id = (h: string | undefined) => /"id":\d+/.exec(h ?? '')?.[0];
    const ids = new Set([...recorded].map(id));
    const both = ours.filter((h) => ids.has(id(h)));
    expect(both.length).toBeGreaterThan(5);
    expect(both.filter((h) => !recorded.has(h))).toEqual([]);
  });
});

describe('replica sets: where the recordings came from', () => {
  it('lists every recording in sources.json', () => {
    const sources = JSON.parse(readFileSync(new URL('../sources.json', dir), 'utf8')) as Record<
      string,
      { files: string[] }
    >;
    expect([...(sources['replset-9.0.9']?.files ?? [])].sort()).toEqual(readdirSync(dir).sort());
  });
});
