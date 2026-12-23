import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { endOfInput, exec, prompt, SECONDS_PER_COMMAND } from '../src';
import type { Playground } from '../src';
import { inspect } from '../src/mongosh/inspect';
import { parseJs } from '../src/mongosh/parse';
import type { Node } from '../src/mongosh/parse';
import type { Value } from '../src/mongosh/value';
import { arr, num, obj, UNDEFINED } from '../src/mongosh/value';
import { PLAYGROUNDS, START } from './playgrounds';

/**
 * mongosh 2.14.3 against mongod 9.0.9 on RHEL 9.8, recorded between three containers
 * (fixtures/reference/mongosh-2.14.3). The sessions are replayed in the lab and must print the
 * same screens, wrapped at 80 columns as the terminal showed them.
 */

const dir = new URL('../fixtures/reference/mongosh-2.14.3/', import.meta.url);
const ref = (name: string) => readFileSync(new URL(name, dir), 'utf8');

/** Literal values only, for the inspect cases: what mongosh's print() got. */
function literal(n: Node): Value {
  switch (n.k) {
    case 'num':
      return num(n.v);
    case 'str':
      return n.v;
    case 'id':
      return (
        { true: true, false: false, null: null, undefined: UNDEFINED } as Record<string, Value>
      )[n.name]!;
    case 'unary':
      return num(-(literal(n.arg) as number));
    case 'obj':
      return obj(n.props.map(([k, v]) => [k, literal(v)]));
    case 'arr':
      return arr(n.items.map((i) => (i ? literal(i) : UNDEFINED)));
    default:
      throw new Error(`not a literal: ${n.k}`);
  }
}

describe('mongosh: printing values', () => {
  const cases = ref('inspect-cases.txt').split('\n').filter(Boolean);
  const printed = ref('inspect-print.txt')
    .split(/^@@@ \d+\n/m)
    .slice(1);
  cases.forEach((src, k) => {
    // The BSON helpers need the shell; plain literals are checked against inspect directly.
    const r = parseJs(src);
    if (r.kind !== 'ok' || r.stmts[0]?.k !== 'expr') throw new Error(src);
    let value: Value;
    try {
      value = literal(r.stmts[0].e);
    } catch {
      return;
    }
    it(src, () => {
      const want = printed[k]!.replace(/\n$/, '');
      const got = typeof value === 'string' ? value : inspect(value, { deep: false, uri: '' });
      expect(got).toBe(want);
    });
  });
});

describe('mongosh: printing values, through the lab', () => {
  // The same cases typed into the lab's own mongosh, BSON helpers included.
  let pg = recordingLab().pg;
  pg = exec(pg, 'mongosh --nodb --quiet').playground;
  const cases = ref('inspect-cases.txt').split('\n').filter(Boolean);
  const printed = ref('inspect-print.txt')
    .split(/^@@@ \d+\n/m)
    .slice(1);
  cases.forEach((src, k) => {
    it(src, () => {
      const r = exec(pg, `print(${src})`);
      // print() returns undefined, which the REPL shows as an empty line.
      const lines = r.output.map((o) => o.text);
      expect(lines.pop()).toBe('');
      expect(lines.join('\n')).toBe(printed[k]!.replace(/\n$/, ''));
    });
  });
});

/** The screen as the 80-column terminal showed it: long lines wrapped, tabs at 8. */
function wrap(lines: string[]): string[] {
  const out: string[] = [];
  for (const raw of lines) {
    let line = '';
    for (const ch of raw) line += ch === '\t' ? ' '.repeat(8 - (line.length % 8)) : ch;
    if (!line) out.push('');
    for (let i = 0; i < line.length; i += 80) out.push(line.slice(i, i + 80).trimEnd());
  }
  return out;
}

/** What differs between runs: IDs, dates, connection numbers, measured times. */
const mask = (line: string) =>
  line
    .replace(/[0-9a-f]{24}/g, '<id>')
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}(Z|\+00:00)/g, '<date>')
    .replace(/connectionId: \d+/, 'connectionId: <n>')
    .replace(/after \d+ms/g, 'after <n>ms');

/**
 * Commands whose output isn't compared: mongosh's build details, and a shell function named
 * without its parentheses, which prints mongosh's internal metadata (the lab shows a dim line).
 */
const NOT_COMPARED =
  /^(\[cloud-user@\w+ ~\]\$ mongosh --build-info|test> (rs\.status|db\.getMongo)$)/;

function dropUncompared(lines: string[]): string[] {
  const out: string[] = [];
  let skipping = false;
  for (const l of lines) {
    const isPrompt = /^(\[cloud-user@\w+ [^\]]+\]\$ |\w*> |\| )/.test(l);
    if (isPrompt) skipping = NOT_COMPARED.test(l);
    else if (skipping) continue;
    out.push(l);
  }
  return out;
}

/** The containers' own limit on open files, which a RHEL VM's mongod.service doesn't hit. */
const CONTAINER_ONLY = /Soft rlimits for open file descriptors too low/;

class Lab {
  t = 0;
  screen: string[] = [];
  constructor(public pg: Playground) {}
  /** Runs a line where the learner is, recording the screen as a terminal shows it. */
  type(line: string, shown = line): void {
    this.t += 3;
    const p = prompt(this.pg);
    const r = exec(this.pg, line, START + 600 + this.t);
    this.pg = r.playground;
    this.screen.push(p + shown, ...r.output.map((o) => o.text));
  }
  /** Ctrl+D on an empty line. */
  end(): void {
    this.t += 3;
    const p = prompt(this.pg);
    const r = endOfInput(this.pg, START + 600 + this.t);
    this.pg = r.playground;
    this.screen.push(p + r.output[0]!.text, ...r.output.slice(1).map((o) => o.text));
  }
  /** Runs a command as root on server k, off screen. */
  on(k: number, cmd: string): void {
    const at = this.pg.at;
    // Another terminal: an open mongosh session there stays as it is.
    const open = this.pg.servers[k]!.mongosh;
    delete this.pg.servers[k]!.mongosh;
    this.pg.at = k;
    this.t += 1;
    const r = exec(this.pg, `sudo ${cmd}`, START + 600 + this.t);
    this.pg = r.playground;
    this.pg.at = at;
    if (open) this.pg.servers[k]!.mongosh = open;
  }
  edit(k: number, path: string, fn: (s: string) => string): void {
    const f = this.pg.servers[k]!.fs.files[path]!;
    f.content = fn(f.content);
  }
}

const HOSTS =
  '10.0.0.10 mongodb0.example.net\n10.0.0.11 mongodb1.example.net\n10.0.0.12 mongodb2.example.net\n';
const REPO =
  "printf '[mongodb-org-9.0]\\nname=MongoDB Repository\\nbaseurl=https://repo.mongodb.org/yum/redhat/9/mongodb-org/9.0/x86_64/\\ngpgcheck=1\\nenabled=1\\ngpgkey=https://pgp.mongodb.com/server-9.asc\\n' | sudo tee /etc/yum.repos.d/mongodb-org-9.0.repo > /dev/null";

/** The containers before the first recording: MongoDB installed, mongod stopped. */
function recordingLab(): Lab {
  const lab = new Lab(PLAYGROUNDS['three-servers-firewalld']!());
  for (const k of [0, 1, 2]) {
    lab.pg.at = k;
    lab.type(REPO);
    lab.type('sudo yum install -y -q mongodb-org');
    lab.edit(k, '/etc/hosts', (s) => s + HOSTS);
    // The containers' host kernel had THP set to madvise.
    lab.edit(k, '/sys/kernel/mm/transparent_hugepage/enabled', () => 'always [madvise] never\n');
  }
  lab.pg.at = 0;
  lab.screen = [];
  return lab;
}

/** A recorded step on another server, as the lab does it ("! mongodb1: firewall-cmd ..."). */
function offScreen(lab: Lab, step: string): void {
  const m = /^! mongodb(\d): (.*)$/.exec(step)!;
  const k = Number(m[1]);
  for (const part of m[2]!.split(' && ')) {
    const sed = /^sed -i (["'])s\/(.*?)\/(.*?)\/\1 \/etc\/mongod.conf$/.exec(part);
    if (sed) {
      const unescape = (x: string) => x.replace(/\\n/g, '\n').replace(/\\"/g, '"');
      lab.edit(k, '/etc/mongod.conf', (s) =>
        s.replace(new RegExp(unescape(sed[2]!), 'm'), unescape(sed[3]!)),
      );
    } else lab.on(k, part.replace(/^firewall-cmd -q /, 'firewall-cmd -q '));
  }
}

function replaySession(name: string, lab = recordingLab()): { got: string[]; want: string[] } {
  for (const step of ref(`${name}.steps`).split('\n').filter(Boolean)) {
    if (step.startsWith('# sleep ')) lab.t += Number(step.slice(8));
    else if (step.startsWith('!')) offScreen(lab, step);
    else if (step === '^D') lab.end();
    else lab.type(step.slice(2));
  }
  const want = ref(`${name}.txt`)
    .replace(/\n$/, '')
    .split('\n')
    .filter((l) => !CONTAINER_ONLY.test(l))
    .map(mask);
  const got = wrap(lab.screen).map(mask);
  return { got: dropUncompared(got), want: dropUncompared(want) };
}

describe('mongosh 2.14.3: recorded sessions replayed', () => {
  // Recorded one after the other on the same three servers, so each starts where the last ended.
  const lab = recordingLab();
  const sessions: [string, number][] = [
    ['connect-local', 0],
    ['connect-remote', 0],
    ['options', 0],
    ['mistakes', 0],
    ['not-initiated', 2],
    ['syntax-and-open-session', 0],
    ['reconnect-reject', 0],
    ['reconnect-drop', 0],
  ];
  for (const [name, at] of sessions) {
    it(name, () => {
      lab.pg.at = at;
      lab.screen = [];
      const { got, want } = replaySession(name, lab);
      expect(got.join('\n')).toBe(want.join('\n'));
    });
  }
});

describe("mongosh 2.14.3: the install page's serverStatus check", () => {
  it('server-status: serverStatus with none: 1, then mongod --version', () => {
    // The PID and the uptimes are this run's.
    const numbers = (l: string) =>
      l.replace(/(pid: Long\(')\d+/, '$1<n>').replace(/(uptime\w*: (Long\(')?)\d+/, '$1<n>');
    const { got, want } = replaySession('server-status');
    expect(got.map(numbers).join('\n')).toBe(want.map(numbers).join('\n'));
  });
});

describe('mongosh: how long failures take', () => {
  /** Lab seconds a line takes beyond the fixed time per command. */
  const took = (lab: Lab, line: string) => {
    const before = lab.pg.clock;
    lab.pg = exec(lab.pg, line).playground;
    return lab.pg.clock - before - SECONDS_PER_COMMAND;
  };

  it('waits out server selection to another server, as recorded', () => {
    const lab = recordingLab();
    lab.on(1, 'systemctl start mongod');
    // Refused, and an unknown name, come back at once.
    expect(took(lab, 'mongosh --host mongodb0.example.net')).toBe(0);
    expect(took(lab, 'mongosh --host mongodb3.example.net')).toBe(0);
    // mongodb1's firewall rejects: mongosh keeps trying for its 30-second server selection.
    expect(took(lab, 'mongosh --host mongodb1.example.net')).toBe(30);
    lab.on(1, 'firewall-cmd --direct --add-rule ipv4 filter INPUT 0 -p tcp --dport 27017 -j DROP');
    expect(took(lab, 'mongosh --host mongodb1.example.net')).toBe(30);
  });

  it("waits as long as the connection string's serverSelectionTimeoutMS says", () => {
    const lab = recordingLab();
    lab.on(1, 'systemctl start mongod');
    const uri = 'mongodb://mongodb1.example.net/?serverSelectionTimeoutMS=5000';
    expect(took(lab, `mongosh '${uri}'`)).toBe(5);
  });

  it('finds a host whatever the case of its name, and never sleeps back in time', () => {
    const lab = recordingLab();
    lab.on(0, 'systemctl start mongod');
    // The name is found, and mongod there listens on localhost only.
    const r = exec(lab.pg, 'mongosh --host MongoDB0.Example.Net');
    expect(r.output.at(-1)!.text).toBe('MongoNetworkError: connect ECONNREFUSED 10.0.0.10:27017');
    took(lab, 'mongosh --quiet');
    expect(took(lab, 'sleep(3000)')).toBe(3);
    expect(took(lab, 'sleep(-3000)')).toBe(0);
  });

  it('gives a local reconnect 2 seconds, and an open session cut by a DROP rule 44', () => {
    const lab = recordingLab();
    lab.on(0, 'systemctl start mongod');
    took(lab, 'mongosh --quiet');
    lab.on(0, 'systemctl stop mongod');
    expect(took(lab, 'db.version()')).toBe(2);
    took(lab, 'exit');
    lab.on(1, 'firewall-cmd --permanent --zone=internal --add-source=10.0.0.0/24');
    lab.on(1, 'firewall-cmd --permanent --zone=internal --add-port=27017/tcp');
    lab.on(1, 'firewall-cmd --reload');
    lab.edit(1, '/etc/mongod.conf', (s) => s.replace('bindIp: 127.0.0.1', 'bindIp: 0.0.0.0'));
    lab.on(1, 'systemctl start mongod');
    expect(took(lab, 'mongosh --host mongodb1.example.net --quiet')).toBe(0);
    lab.on(1, 'firewall-cmd --direct --add-rule ipv4 filter INPUT 0 -p tcp --dport 27017 -j DROP');
    expect(took(lab, 'db.version()')).toBe(44);
  });
});

describe('mongosh: where the recordings came from', () => {
  it('lists every recording in sources.json', () => {
    const sources = JSON.parse(readFileSync(new URL('../sources.json', dir), 'utf8')) as Record<
      string,
      { files: string[] }
    >;
    expect([...sources['mongosh-2.14.3']!.files].sort()).toEqual(readdirSync(dir).sort());
  });
});
