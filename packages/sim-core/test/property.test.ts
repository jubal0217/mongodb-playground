import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createPlayground, exec } from '../src';
import type { Playground } from '../src';
import { START } from './playgrounds';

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

// The same shapes without any way to spell sudo or su: no letter s, and no backslash for escapes.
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
    expect(exec(start(), "printf '\\'").output).toEqual([{ text: '\\', kind: 'out' }]);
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
