import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createPlayground, exec } from '../src';
import type { Playground } from '../src';
import { collate } from '../src/collate';
import { PLAYGROUNDS, START } from './playgrounds';

const start = (): Playground =>
  createPlayground({
    servers: [
      // firewalld runs on the first, so firewall-cmd gets random input too.
      { name: 'mongodb0', ip: '10.0.0.10', firewalld: true },
      { name: 'mongodb1', ip: '10.0.0.11' },
    ],
    at: 0,
    start: START,
  });

// Shell-shaped input: the characters bash treats specially, plus words the lab knows.
const piece = fc.oneof(
  fc.constantFrom(
    ' ',
    "'",
    '"',
    '\\',
    '$',
    '|',
    '&',
    ';',
    '<',
    '>',
    '(',
    ')',
    '\n',
    '~',
    '#',
    '{',
    '}',
    '*',
    '=',
    '-',
    '%',
  ),
  fc.constantFrom(
    'echo',
    'printf',
    'cat',
    'tee',
    'cd',
    'sudo',
    'exit',
    'EOF',
    '<<',
    '$(',
    '2>&1',
    '/etc',
    'x',
    '%s',
    '%d',
    '\\n',
    'sudo -i',
    'sudo -s',
    'su -',
    'sudo -u',
    'whoami',
    'id',
    'groups',
    '/root',
    'ssh',
    'cloud-user@10.0.0.11',
    'root@10.0.0.10',
    '10.0.0.10',
    'yes',
    'no',
    'yum install',
    'rm -i',
    'rm -r',
    'cp -i',
    'mv',
    'sleep 1',
    '/lib/systemd/',
    '{a,b}',
    '`',
    './',
    'dnf',
    '-y',
    'mongodb-org',
    'remove',
    'rpm -q',
    '/etc/yum.repos.d/m.repo',
    'baseurl=https://repo.mongodb.org/yum/redhat/9/mongodb-org/9.0/x86_64/',
    'systemctl',
    ' start',
    ' stop',
    ' restart',
    ' status',
    ' enable --now',
    ' daemon-reload',
    ' mongod',
    'journalctl -xeu',
    '/etc/mongod.conf',
    'replication:\n',
    '  replSetName: rs0',
    '/etc/systemd/system/x.service',
    'ExecStart=/bin/sh -c ',
    '/sys/kernel/mm/transparent_hugepage/enabled',
    'git clone https://github.com/mongodb/mongodb-selinux',
    'cd mongodb-selinux',
    'make',
    ' install',
    'selinux-policy-devel',
    'getenforce',
    'setenforce 0',
    'sestatus',
    'semodule -l',
    'firewalld',
    'firewall-cmd',
    ' --permanent',
    ' --zone=internal',
    ' --add-source=10.0.0.0/24',
    ' --add-port=27017/tcp',
    ' --add-port=27017',
    ' --reload',
    ' --list-all',
    ' --timeout=1m',
    " --add-rich-rule='rule family=ipv4 source address=10.0.0.11 reject'",
    ' --direct --add-rule ipv4 filter INPUT 0 -j DROP',
    ' --new-policy=p',
    ' --policy=p --add-ingress-zone=internal',
    ' --panic-on',
    ' --set-default-zone=internal',
  ),
  fc.string({ maxLength: 4 }),
);
const line = fc.array(piece, { maxLength: 12 }).map((a) => a.join(''));
const session = fc.array(line, { maxLength: 8 });

function run(playground: Playground, lines: string[]) {
  const outputs = [];
  for (const l of lines) {
    const r = exec(playground, l);
    outputs.push(r.output, r.notes, r.partial, r.clear);
    playground = r.playground;
  }
  return { playground, outputs };
}

// The same shapes without a way to spell sudo or su: s only inside the /etc paths, no backslash.
const noRoot = fc
  .array(
    fc.oneof(
      fc.constantFrom(' ', "'", '"', '$', '|', ';', '>', '>>', '<', '\n', '~', '-', '2>&1'),
      fc.constantFrom('echo', 'printf', 'cat', 'tee', 'tee -a', 'cd', 'exit', 'id', 'whoami'),
      fc.constantFrom('/etc/hosts', '/etc/passwd', '/root', '/root/x', '/', '/tmp/x', '/x', '%d'),
      fc.stringMatching(/^[^s\\]{0,4}$/),
    ),
    { maxLength: 12 },
  )
  .map((a) => a.join(''));

describe('engine properties', () => {
  it("never lets cloud-user change root's files without sudo", () => {
    fc.assert(
      fc.property(fc.array(noRoot, { maxLength: 8 }), (lines) => {
        const before = start().servers[0]!.fs;
        const after = run(start(), lines).playground.servers[0]!.fs;
        for (const [path, f] of Object.entries(before.files)) {
          if (f.owner === 'root') expect(after.files[path], path).toEqual(f);
        }
        for (const path of Object.keys(after.files)) {
          if (!before.files[path]) expect(path).toMatch(/^\/(home\/cloud-user|tmp)\//);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('never throws, whatever is typed', () => {
    fc.assert(
      fc.property(session, (lines) => void run(start(), lines)),
      { numRuns: 400 },
    );
  });

  it('gives the same output for the same input', () => {
    fc.assert(
      fc.property(session, (lines) => {
        expect(run(start(), lines)).toEqual(run(start(), lines));
      }),
      { numRuns: 150 },
    );
  });

  it('survives any format and arguments in printf and echo -e', () => {
    const q = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
    fc.assert(
      fc.property(fc.string(), fc.array(fc.string(), { maxLength: 4 }), (fmt, args) => {
        exec(start(), `printf ${q(fmt)} ${args.map(q).join(' ')}`);
        exec(start(), `echo -e ${q(fmt)}`);
      }),
      { numRuns: 400 },
    );
    expect(exec(start(), "printf '\\'").output).toMatchObject([{ text: '\\', kind: 'out' }]);
  });

  it('never moves the clock back, whatever real times are passed in', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(line, fc.integer({ min: -100, max: 100_000 })), { maxLength: 8 }),
        (steps) => {
          let pg = start();
          for (const [l, t] of steps) {
            const next = exec(pg, l, START + t).playground;
            expect(next.clock).toBeGreaterThanOrEqual(Math.max(pg.clock, t));
            pg = next;
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('leaves the playground it was given unchanged', () => {
    fc.assert(
      fc.property(line, (l) => {
        const before = start();
        const copy = JSON.stringify(before);
        exec(before, l);
        expect(JSON.stringify(before)).toBe(copy);
      }),
      { numRuns: 200 },
    );
  });

  it('keeps the playground plain JSON, so a save reloads the same', () => {
    fc.assert(
      fc.property(session, (lines) => {
        const { playground } = run(start(), lines);
        expect(JSON.parse(JSON.stringify(playground))).toEqual(playground);
      }),
      { numRuns: 150 },
    );
  });
});

// JavaScript-shaped input for an open mongosh session.
const jsPiece = fc.oneof(
  fc.constantFrom(
    ' ',
    '(',
    ')',
    '{',
    '}',
    '[',
    ']',
    ':',
    ',',
    ';',
    '.',
    "'",
    '"',
    '`',
    '\n',
    '=',
    '+',
    '-',
    '*',
    '/',
    '!',
    '?',
    '?.',
    '++',
    '--',
    '=>',
    '/*',
    '//',
    '\\',
    '“',
    '0',
    '1e3',
    '-0',
  ),
  fc.constantFrom(
    'db',
    'rs',
    '.status()',
    '.conf()',
    '.initiate(',
    '.hello()',
    '.getMongo()',
    '.version()',
    '.getSiblingDB(',
    '.adminCommand(',
    '.runCommand(',
    '{ ping: 1 }',
    'use admin',
    'show dbs',
    'show collections',
    'exit',
    'quit()',
    'help',
    'it',
    'x',
    'cfg',
    'cfg.members',
    'var',
    'let',
    'const',
    'for',
    'function',
    '_id',
    'members',
    'host',
    '"mongodb0.example.net:27017"',
    'ObjectId(',
    'NumberLong(',
    'ISODate(',
    'Timestamp(',
    'print(',
    'printjson(',
    'sleep(10)',
    'db.foo.find()',
    'rs.status',
    'undefined',
    'null',
    'NaN',
    'Infinity',
    'mongosh --host',
  ),
  fc.string({ maxLength: 3 }),
);
const jsLine = fc.array(jsPiece, { maxLength: 10 }).map((a) => a.join(''));

/** mongod installed and running on mongodb0, and a mongosh session open there. */
const inMongosh = (() => {
  let pg = createPlayground({
    servers: [{ name: 'mongodb0', ip: '10.0.0.10', hostname: 'mongodb0.example.net' }],
    at: 0,
    start: START,
  });
  for (const l of [
    "printf '[mongodb-org-9.0]\\nname=MongoDB Repository\\nbaseurl=https://repo.mongodb.org/yum/redhat/9/mongodb-org/9.0/x86_64/\\ngpgcheck=1\\nenabled=1\\ngpgkey=https://pgp.mongodb.com/server-9.asc\\n' | sudo tee /etc/yum.repos.d/mongodb-org-9.0.repo > /dev/null",
    'sudo yum install -y -q mongodb-org',
    'sudo systemctl start mongod',
    'mongosh --quiet',
  ]) {
    pg = exec(pg, l).playground;
  }
  return pg;
})();

describe('mongosh properties', () => {
  it('has a session open to start from', () => {
    expect(inMongosh.servers[0]!.mongosh).toBeDefined();
  });

  it('never throws, gives the same output for the same input, and stays plain JSON', () => {
    fc.assert(
      fc.property(fc.array(jsLine, { maxLength: 6 }), (lines) => {
        const a = run(inMongosh, lines);
        expect(run(inMongosh, lines)).toEqual(a);
        expect(JSON.parse(JSON.stringify(a.playground))).toEqual(a.playground);
      }),
      { numRuns: 300 },
    );
  });
});

/** An initiated three-member set, with a mongosh session open on mongodb0. */
const inReplicaSet = (() => {
  let pg = PLAYGROUNDS['three-servers-replset-ready']!();
  for (const l of [
    'mongosh --quiet',
    'rs.initiate( { _id : "rs0", members: [ { _id: 0, host: "mongodb0.example.net:27017" }, { _id: 1, host: "mongodb1.example.net:27017" }, { _id: 2, host: "mongodb2.example.net:27017" } ] })',
    '',
    '',
  ]) {
    pg = exec(pg, l).playground;
  }
  return pg;
})();

const rsLine = fc
  .array(
    fc.oneof(
      jsPiece,
      fc.constantFrom(
        'rs.stepDown()',
        'rs.freeze(',
        'rs.add("mongodb2.example.net:27017")',
        'rs.remove("mongodb2.example.net:27017")',
        'rs.reconfig(',
        'rs.conf()',
        'rs.status()',
        'cfg = rs.conf()',
        'cfg.members[0].priority = 2',
        'rs.reconfig(cfg)',
        'exit',
        'sudo systemctl stop mongod',
        'sudo systemctl start mongod',
        'mongosh --quiet',
        'mongosh --host mongodb1.example.net --quiet',
        'db.hello()',
        'rs.printReplicationInfo()',
        'rs.printSecondaryReplicationInfo()',
        'show dbs',
      ),
    ),
    { maxLength: 6 },
  )
  .map((a) => a.join(''));

describe('replica set properties', () => {
  it('starts from a set with a primary', () => {
    expect(inReplicaSet.replsets?.rs0?.primary).toBe(0);
  });

  it('never throws, gives the same output for the same input, and stays plain JSON', () => {
    fc.assert(
      fc.property(fc.array(rsLine, { maxLength: 6 }), (lines) => {
        const a = run(inReplicaSet, lines);
        expect(run(inReplicaSet, lines)).toEqual(a);
        expect(JSON.parse(JSON.stringify(a.playground))).toEqual(a.playground);
      }),
      { numRuns: 150 },
    );
  });
});

describe('everyday commands: properties', () => {
  const fresh = () => PLAYGROUNDS['one-server']!();
  const name = fc.constantFrom('a', 'b', 'c', 'a/b', 'a/x.txt', 'b/y.conf', 'c/a', '*.txt', 'a/*');
  const op = fc.oneof(
    name.map((n) => `mkdir -p ${n}`),
    name.map((n) => `touch ${n}`),
    fc.tuple(name, name).map(([x, y]) => `cp -r ${x} ${y}`),
    fc.tuple(name, name).map(([x, y]) => `mv ${x} ${y}`),
    name.map((n) => `rm -rf ${n}`),
    name.map((n) => `rm ${n}`),
    name.map((n) => `ls -la ${n}`),
    name.map((n) => `echo text > ${n}`),
  );

  it('file commands keep the tree whole: every path has a directory above it', () => {
    fc.assert(
      fc.property(fc.array(op, { maxLength: 25 }), (cmds) => {
        let pg = fresh();
        for (const cmd of cmds) pg = exec(pg, cmd).playground;
        const fs = pg.servers[0]!.fs;
        for (const p of [...Object.keys(fs.dirs), ...Object.keys(fs.files)]) {
          if (p === '/') continue;
          const parent = p.slice(0, p.lastIndexOf('/')) || '/';
          expect(
            fs.dirs[parent],
            `${p} lost its directory after: ${cmds.join('; ')}`,
          ).toBeDefined();
        }
      }),
      { numRuns: 150 },
    );
  });

  const line = fc.stringMatching(/^[A-Za-z0-9 ._:-]{0,12}$/);

  it('sort prints the same lines, each no greater than the next', () => {
    fc.assert(
      fc.property(fc.array(line, { minLength: 1, maxLength: 12 }), (lines) => {
        let pg = fresh();
        pg.servers[0]!.fs.files['/tmp/in.txt'] = {
          content: lines.map((l) => l + '\n').join(''),
          owner: 'cloud-user',
          group: 'cloud-user',
          mode: 0o644,
        };
        const r = exec(pg, 'sort /tmp/in.txt');
        pg = r.playground;
        const out = r.output.map((l) => l.text);
        expect([...out].sort()).toEqual([...lines].sort());
        for (let k = 1; k < out.length; k++)
          expect(collate(out[k - 1]!, out[k]!)).toBeLessThanOrEqual(0);
      }),
      { numRuns: 100 },
    );
  });

  it('head -n K and tail -n +K+1 split a file without losing a line', () => {
    fc.assert(
      fc.property(fc.array(line, { maxLength: 15 }), fc.nat(16), (lines, k) => {
        const pg = fresh();
        pg.servers[0]!.fs.files['/tmp/in.txt'] = {
          content: lines.map((l) => l + '\n').join(''),
          owner: 'cloud-user',
          group: 'cloud-user',
          mode: 0o644,
        };
        const top = exec(pg, `head -n ${k} /tmp/in.txt`).output.map((l) => l.text);
        const rest = exec(pg, `tail -n +${k + 1} /tmp/in.txt`).output.map((l) => l.text);
        expect([...top, ...rest]).toEqual(lines);
      }),
      { numRuns: 100 },
    );
  });
});
