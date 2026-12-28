import { createHash, createHmac, pbkdf2Sync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { catchUp, echoOf, endOfInput, exec, interrupt, prompt } from '../src';
import type { Playground } from '../src';
import { credential, matches, sha256 } from '../src/mongod/scram';
import { asksPassword } from '../src/mongosh/users';
import { parseJs } from '../src/mongosh/parse';
import { PLAYGROUNDS } from './playgrounds';

const recorded = (name: string) =>
  readFileSync(
    new URL(`../fixtures/reference/access-control-9.0.9/${name}`, import.meta.url),
    'utf8',
  );

const run = (pg: Playground, ...lines: string[]) =>
  lines.reduce((p, l) => exec(p, l).playground, pg);
const shown = (pg: Playground, line: string) =>
  exec(pg, line)
    .output.map((l) => l.text)
    .join('\n');

const ADMIN =
  'db.createUser({ user: "myUserAdmin", pwd: passwordPrompt(), roles: [{ role: "userAdminAnyDatabase", db: "admin" }, { role: "readWriteAnyDatabase", db: "admin" }] })';
const TESTER =
  'db.createUser({ user: "myTester", pwd: passwordPrompt(), roles: [{ role: "readWrite", db: "test" }, { role: "read", db: "reporting" }] })';

/** The recorded sessions' server: both users, and access control on. */
const secured = () =>
  run(
    PLAYGROUNDS.standalone!(),
    'mongosh --quiet',
    'use admin',
    ADMIN,
    'secret one',
    'use test',
    TESTER,
    'secret two',
    'exit',
    "sudo sed -i 's/^#security:/security:\\n  authorization: enabled/' /etc/mongod.conf",
    'sudo systemctl restart mongod',
  );

describe('passwords', () => {
  it('hashes as SHA-256 and SCRAM-SHA-256 do', () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => i * 7);
      expect(Buffer.from(sha256(bytes)).toString('hex')).toBe(
        createHash('sha256').update(bytes).digest('hex'),
      );
    }
    const salt = 'c3'.repeat(28);
    for (const password of ['x', 'ünï çødé 🔑', 'long '.repeat(20)]) {
      const salted = pbkdf2Sync(
        password.normalize('NFKC'),
        Buffer.from(salt, 'hex'),
        15000,
        32,
        'sha256',
      );
      const key = createHmac('sha256', salted).update('Client Key').digest();
      expect(credential(password, salt).storedKey).toBe(
        createHash('sha256').update(key).digest('hex'),
      );
    }
  });

  it('makes the key that MongoDB 9.0.9 stored for the same password and salt', () => {
    const field = (name: string) =>
      new RegExp(`${name}: '([^']+)'`).exec(recorded('errors.txt'))![1]!;
    const kept = credential('secret one', Buffer.from(field('salt'), 'base64').toString('hex'));
    expect(Buffer.from(kept.storedKey, 'hex').toString('base64')).toBe(field('storedKey'));
    expect(matches('secret one', kept)).toBe(true);
    expect(matches('secret two', kept)).toBe(false);
  });

  it('are never in the playground, not even while a question waits', () => {
    let pg = PLAYGROUNDS.standalone!();
    const lines: [string, string?][] = [
      ['mongosh --quiet'],
      ['use admin'],
      [ADMIN, 'pass-one'],
      ['db.changeUserPassword("myUserAdmin", passwordPrompt())', 'pass-two'],
      ['db.auth("myUserAdmin")', 'pass-two'],
      ['db.auth("myUserAdmin", passwordPrompt())', 'pass-wrong'],
      ['db.updateUser("myUserAdmin", { pwd: "pass-typed" })'],
      ['kept = passwordPrompt()'],
      ['exit'],
      ['mongosh -u myUserAdmin', 'pass-typed'],
      ['exit'],
    ];
    for (const [line, password] of lines) {
      pg = exec(pg, line).playground;
      expect(echoOf(pg.ask)).toBe(password === undefined ? 'plain' : 'stars');
      if (password !== undefined) pg = exec(pg, password).playground;
      expect(JSON.stringify(pg)).not.toContain('pass-');
    }
    expect(pg.servers[0]!.mongodStore!['/var/lib/mongo']!.users[0]!.loggedIn).toBe(true);
  });

  it('are asked for only where they are hashed or compared, one at a time', () => {
    const asks = (src: string) => {
      const r = parseJs(src);
      return r.kind === 'ok' ? asksPassword(r.stmts[0]!) : r.kind;
    };
    expect(asks(ADMIN)).toBe('yes');
    expect(asks('db.auth("a")')).toBe('yes');
    expect(asks('db.getSiblingDB("admin").auth("a", passwordPrompt())')).toBe('yes');
    expect(asks('db.auth("a", true ? passwordPrompt() : "b")')).toBe('yes');
    expect(asks('db.auth("a", "b")')).toBe('no');
    for (const src of [
      'passwordPrompt()',
      'x = passwordPrompt()',
      'let x = passwordPrompt()',
      'print(passwordPrompt())',
      'db.foo.insertOne({ p: passwordPrompt() })',
      'db.createUser(x = { pwd: passwordPrompt() })',
      'db.auth("a", passwordPrompt() + "b")',
      'db.auth("a", -passwordPrompt())',
      'db.createUser({ pwd: [passwordPrompt()] })',
      'db.createUser(new Date(passwordPrompt()))',
      'db.createUser({ user: passwordPrompt(), pwd: passwordPrompt(), roles: [] })',
      'passwordPrompt().length',
    ])
      expect(asks(src), src).toBe('elsewhere');
  });

  it('can be left with Ctrl+C or Ctrl+D', () => {
    const asked = run(PLAYGROUNDS.standalone!(), 'mongosh --quiet', 'use admin', ADMIN);
    for (const leave of [
      (pg: Playground) => interrupt(pg, true),
      (pg: Playground) => endOfInput(pg),
    ]) {
      const r = leave(asked);
      expect(r.output.map((l) => l.text)).toEqual(['Error: The request was aborted by the user']);
      expect(prompt(r.playground)).toBe('admin> ');
      const login = leave(run(PLAYGROUNDS.standalone!(), 'mongosh -u a; echo $?'));
      expect(login.output.map((l) => l.text)).toEqual([
        '',
        'Error: The request was aborted by the user',
        '1',
      ]);
    }
  });

  it("aren't asked for in a script", () => {
    const pg = PLAYGROUNDS.standalone!();
    expect(shown(pg, `mongosh --quiet --eval 'db.auth("a")'`)).toContain('one password at a time');
  });
});

/** The commands typed in a recorded mongosh session, each with the output it gave. */
function* typed(text: string): Generator<[string, string]> {
  let command: string | null = null;
  let output: string[] = [];
  for (const line of text.split('\n')) {
    const [, input] = /^(?:test|admin|reporting)> (.+)$/.exec(line) ?? [];
    if (input !== undefined || /^\[cloud-user/.test(line)) {
      if (command) yield [command, output.join('\n')];
      command = input ?? null;
      output = [];
    } else output.push(line);
  }
}

/** Without IDs and the terminal's line breaks. */
const same = (text: string) =>
  text
    .replace(/\s+/g, '')
    .replace(/[0-9a-f]{24}/g, 'ID')
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'UUID');

describe('access control, as recorded with MongoDB 9.0.9', () => {
  const play = (pg: Playground, name: string, skip: RegExp) => {
    let compared = 0;
    for (const [line, output] of typed(recorded(name))) {
      if (line === 'exit') break;
      const r = exec(pg, line);
      pg = r.playground;
      if (skip.test(line)) {
        if (pg.ask) pg = exec(pg, 'secret one').playground;
        continue;
      }
      expect(same(r.output.map((l) => l.text).join('')), line).toBe(same(output));
      compared++;
    }
    return compared;
  };

  it('refuses commands without a login', () => {
    const pg = run(secured(), 'mongosh --quiet');
    // Sizes grow with a server's age, and passwordPrompt() writes stars.
    expect(play(pg, 'no-login.txt', /passwordPrompt|db\.auth\("myUserAdmin"\)|show dbs/)).toBe(23);
  });

  it('lets a user do what its roles allow, and no more', () => {
    const pg = run(
      secured(),
      'mongosh --quiet -u myTester --authenticationDatabase test',
      'secret two',
    );
    expect(play(pg, 'roles.txt', /^$/)).toBe(23);
  });
});

describe('shutting mongod down from mongosh', () => {
  it('stops the service, and hands over a primary', () => {
    let pg = run(PLAYGROUNDS['three-servers-replset-ready']!(), 'mongosh --quiet');
    pg = run(
      pg,
      'rs.initiate({ _id: "rs0", members: [0, 1, 2].length ? [{ _id: 0, host: "mongodb0.example.net:27017" }, { _id: 1, host: "mongodb1.example.net:27017" }, { _id: 2, host: "mongodb2.example.net:27017" }] : [] })',
      'sleep(20000)',
    );
    expect(pg.replsets!.rs0!.primary).toBe(0);
    const before = pg.clock;
    pg = run(pg, 'db.adminCommand({ shutdown: 1 })');
    expect(pg.servers[0]!.mongod).toBeNull();
    expect(pg.servers[0]!.systemd.units['mongod.service']!.active).toBe('inactive');
    // A member waits 15 seconds before it stops.
    expect(pg.clock - before).toBeGreaterThanOrEqual(15);
    expect(pg.replsets!.rs0!.primary).not.toBe(0);
  });
});

describe('rights, as recorded in rights.txt', () => {
  const file = recorded('rights.txt');

  it('asks for a login with a key file alone, on a replica set too', () => {
    let pg = run(
      PLAYGROUNDS.standalone!(),
      'echo abcdef | sudo tee /etc/mongod.key',
      "sudo sed -i 's/^#security:/security:\\n  keyFile: \\/etc\\/mongod.key/; s/^#replication:/replication:\\n  replSetName: rs0/' /etc/mongod.conf",
      'sudo systemctl restart mongod',
      'mongosh --quiet',
      'rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "127.0.0.1:27017" }] })',
    );
    pg = catchUp(pg, pg.start + pg.clock + 15);
    pg = run(pg, 'use admin', 'db.createUser({ user: "me", pwd: "x", roles: ["root"] })');
    for (const [line, says] of [
      ['show dbs', 'Command listDatabases requires authentication'],
      ['show users', 'Command usersInfo requires authentication'],
      ['rs.status().ok', 'Command replSetGetStatus requires authentication'],
    ] as const) {
      expect(file).toContain(`--- ${line}\nMongoServerError: ${says}`);
      expect(shown(pg, line)).toBe(`MongoServerError[Unauthorized]: ${says}`);
    }
    pg = run(pg, 'db.auth("me", "x")');
    expect(shown(pg, 'show dbs')).toMatch(/^admin /);
  });

  it('stops mongod from another server only with access control', () => {
    const says = 'shutdown must run from localhost when running db without auth';
    expect(file).toContain(says);
    let pg = PLAYGROUNDS['three-servers-replset-ready']!();
    pg = run(pg, 'mongosh --quiet --host mongodb1.example.net');
    expect(shown(pg, 'db.adminCommand({ shutdown: 1 })')).toBe(
      `MongoServerError[Unauthorized]: ${says}`,
    );
    expect(pg.servers[1]!.mongod).toBeTruthy();
  });

  it('keeps no password typed inside a command in its record of what worked', () => {
    const pg = run(secured(), 'mongosh --quiet -u myUserAdmin -p "secret one"', 'use admin');
    const next = run(pg, 'p = "TOPSECRET"; db.changeUserPassword("myUserAdmin", p)');
    expect(JSON.stringify(next.servers[0]!.worked)).not.toContain('TOPSECRET');
    expect(next.servers[0]!.worked.mongosh.at(-1)).toBe('changeUserPassword(');
  });
});
