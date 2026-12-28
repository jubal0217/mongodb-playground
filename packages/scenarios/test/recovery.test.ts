import { describe, expect, it } from 'vitest';
import type { Playground } from '@playground/sim-core';
import { echoOf, exec, focusServer } from '@playground/sim-core';
import type { Scenario } from '../src';
import { createUser, goals, mongodConf, nextHint, osConfig, scenarios } from '../src';
import { begin, DOCMAP, finished, followOne, walk } from './helpers';

/** Labs that went wrong first. From each of them the hints lead to the end, one command at a time. */

const PASSWORD = 'secret';
const type = (pg: Playground, ...lines: string[]): Playground =>
  lines.reduce((p, line) => {
    const there = p.at === null && !line.startsWith('ssh') ? focusServer(p, 0) : p;
    const next = exec(there, line).playground;
    return echoOf(next.ask) === 'plain' ? next : exec(next, PASSWORD).playground;
  }, pg);

/** Follows the hints up to a step. */
function upTo(sc: Scenario, step: string): Playground {
  let pg = begin(sc);
  for (let n = 0; n < 60; n++) {
    const h = nextHint(sc, pg, DOCMAP)!;
    if (h.step === step) return pg;
    pg = followOne(pg, h);
  }
  throw new Error(`${sc.id}: the hints don't get to ${step}`);
}
const status = (sc: Scenario, pg: Playground, step: string) =>
  goals(sc, pg).find((g) => g.step === step)!.status;

const SECURE = [
  "sudo sed -i 's/^#security:/security:\\n  authorization: enabled/' /etc/mongod.conf",
  'sudo systemctl restart mongod',
];
const user = (name: string, ...roles: string[]) =>
  `db.createUser({ user: "${name}", pwd: passwordPrompt(), roles: [${roles
    .map((r) => `{ role: "${r.split('@')[0]}", db: "${r.split('@')[1]}" }`)
    .join(', ')}] })`;
const WRONG = 'mongosh --quiet -u myUserAdmin -p wrong';

const CASES: [Scenario, string, () => Playground][] = [
  [
    createUser,
    'access control on before there is a user',
    () => type(begin(createUser), ...SECURE),
  ],
  [
    createUser,
    'the user administrator without the right role',
    () =>
      type(
        begin(createUser),
        'mongosh --quiet',
        'use admin',
        user('myUserAdmin', 'readWriteAnyDatabase@admin'),
        'exit',
        ...SECURE,
      ),
  ],
  [
    createUser,
    'the user administrator in the wrong database',
    () =>
      type(
        begin(createUser),
        'mongosh --quiet',
        user('myUserAdmin', 'userAdminAnyDatabase@admin', 'readWriteAnyDatabase@admin'),
        'exit',
        ...SECURE,
      ),
  ],
  [
    createUser,
    'another user first',
    () =>
      type(
        begin(createUser),
        'mongosh --quiet',
        'use admin',
        user('me', 'root@admin'),
        'exit',
        ...SECURE,
      ),
  ],
  [
    createUser,
    'a forgotten password',
    () => type(upTo(createUser, 'log-in'), 'exit', WRONG, WRONG),
  ],
  [
    createUser,
    'a second user with a role too many',
    () =>
      type(
        upTo(createUser, 'create-tester'),
        'use test',
        user('myTester', 'readWrite@test', 'read@reporting', 'readWrite@reporting'),
      ),
  ],
  [
    mongodConf,
    'another port before mongod was asked for its settings',
    () =>
      type(
        begin(mongodConf),
        'cat /etc/mongod.conf',
        "sudo sed -i 's/port: 27017/port: 27018/' /etc/mongod.conf",
        'sudo systemctl restart mongod',
      ),
  ],
  [
    mongodConf,
    'the typo put right before its reason was read',
    () =>
      type(
        upTo(mongodConf, 'find-the-reason'),
        "sudo sed -i 's/prot: 27018/port: 27018/' /etc/mongod.conf",
        'sudo systemctl restart mongod',
      ),
  ],
  [
    osConfig,
    'a restart before anything was set',
    () => type(begin(osConfig), 'mongosh', 'exit', 'sudo reboot', 'ssh cloud-user@10.0.0.10'),
  ],
];

describe('labs that went wrong', () => {
  it.each(CASES.map(([sc, what, from]) => [`${sc.id}: ${what}`, sc, from] as const))(
    '%s',
    (_, sc, from) => {
      expect(finished(sc, walk(sc, { from: from(), one: true, limit: 60 }).pg)).toBe(true);
    },
  );

  it.each(scenarios.map((sc) => [sc.id, sc] as const))(
    '%s ends too when nothing goes wrong and each hint is asked for again',
    (_, sc) => {
      expect(finished(sc, walk(sc, { one: true }).pg)).toBe(true);
    },
  );
});

describe('steps that stay as they are', () => {
  it('mongod-conf: a repair counts only after the mistake, and the reason stays found', () => {
    let pg = upTo(mongodConf, 'make-a-typo');
    expect(status(mongodConf, pg, 'put-it-right')).toBe('todo');
    // All of it on one line, and the repair in the learner's own words.
    pg = type(
      pg,
      'exit',
      "sudo sed -i 's/port:/prot:/' /etc/mongod.conf; sudo systemctl restart mongod; sudo journalctl -u mongod -n 6",
    );
    expect(status(mongodConf, pg, 'find-the-reason')).toBe('done');
    pg = type(
      pg,
      'grep prot /etc/mongod.conf',
      "sudo sed -i 's/prot: 27018/port: 27018/' /etc/mongod.conf",
      'sudo systemctl restart mongod',
    );
    expect(finished(mongodConf, pg)).toBe(true);
    expect(finished(mongodConf, type(pg, 'sudo reboot'))).toBe(true);
  });

  it('os-config: only a restart after the last setting counts, and looking is not setting', () => {
    let pg = type(begin(osConfig), 'sudo reboot', 'ssh cloud-user@10.0.0.10');
    expect(status(osConfig, pg, 'restart-server')).toBe('done');
    pg = type(pg, 'echo "vm.swappiness = 1" | sudo tee -a /etc/sysctl.conf', 'sudo sysctl -p');
    expect(status(osConfig, pg, 'restart-server')).toBe('todo');
    pg = type(pg, 'sudo reboot', 'ssh cloud-user@10.0.0.10', 'sudo sysctl -p', 'mongosh', 'exit');
    expect(status(osConfig, pg, 'what-stayed')).toBe('todo');
    expect(status(osConfig, type(pg, 'sysctl vm.swappiness'), 'what-stayed')).toBe('done');
  });

  it('os-config: the read-ahead has to be looked at after the switch', () => {
    const pg = type(upTo(osConfig, 'use-profile'), 'sudo tuned-adm profile virtual-guest-thp');
    expect(status(osConfig, pg, 'use-profile')).toBe('todo');
    expect(status(osConfig, type(pg, 'sudo blockdev --getra /dev/vda'), 'use-profile')).toBe(
      'done',
    );
  });
});
