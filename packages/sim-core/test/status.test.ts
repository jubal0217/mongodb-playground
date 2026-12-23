import { describe, expect, it } from 'vitest';
import { catchUp, exec, focusServer, serverStatus } from '../src';
import type { Playground } from '../src';
import { PLAYGROUNDS, START } from './playgrounds';

const type = (pg: Playground, ...lines: string[]) =>
  lines.reduce((p, line) => exec(p, line).playground, pg);
const all = (pg: Playground) => pg.servers.map((_, k) => serverStatus(pg, k));
const clockOf = (pg: Playground) => pg.start + pg.clock;

const REPO =
  "printf '[mongodb-org-9.0]\\nname=MongoDB Repository\\nbaseurl=https://repo.mongodb.org/yum/redhat/9/mongodb-org/9.0/x86_64/\\ngpgcheck=1\\nenabled=1\\ngpgkey=https://pgp.mongodb.com/server-9.asc\\n' | sudo tee /etc/yum.repos.d/mongodb-org-9.0.repo > /dev/null";
const INITIATE =
  'rs.initiate({_id: "rs0", members: [{_id: 0, host: "mongodb0.example.net:27017"}, {_id: 1, host: "mongodb1.example.net:27017"}, {_id: 2, host: "mongodb2.example.net:27017"}]})';

describe('what a server card shows', () => {
  it('follows mongod from the install to a failed start', () => {
    let pg = PLAYGROUNDS['one-server']!();
    expect(serverStatus(pg, 0)).toEqual({ mongod: 'not-installed', port: null, role: null });
    pg = type(pg, REPO, 'sudo yum install -y -q mongodb-org');
    expect(serverStatus(pg, 0).mongod).toBe('stopped');
    pg = type(pg, 'sudo systemctl start mongod');
    expect(serverStatus(pg, 0).mongod).toBe('running');
    pg = type(pg, "sudo sed -i 's/port: 27017/port: abc/' /etc/mongod.conf");
    pg = type(pg, 'sudo systemctl restart mongod');
    expect(serverStatus(pg, 0).mongod).toBe('failed');
  });

  it('says what the other servers get on port 27017', () => {
    const ports = (pg: Playground) => all(pg).map((s) => s.port);
    let pg = PLAYGROUNDS['three-servers-firewalld']!();
    expect(ports(pg)).toEqual(['blocked', 'blocked', 'blocked']);
    pg = type(pg, REPO, 'sudo yum install -y -q mongodb-org', 'sudo systemctl start mongod');
    expect(ports(pg)[0]).toBe('blocked');

    const open = 'sudo firewall-cmd --zone=internal --add-port=27017/tcp';
    pg = type(pg, open, 'sudo firewall-cmd --zone=internal --add-source=10.0.0.11');
    expect(ports(pg)[0]).toBe('localhost');
    pg = type(pg, 'sudo systemctl stop mongod');
    expect(ports(pg)[0]).toBe('closed');
    pg = type(
      pg,
      "sudo sed -i 's/bindIp: 127.0.0.1/bindIp: localhost,10.0.0.10/' /etc/mongod.conf",
      'sudo systemctl start mongod',
    );
    expect(ports(pg)[0]).toEqual({ only: [1] });
    pg = type(pg, 'sudo firewall-cmd --zone=internal --add-source=10.0.0.12');
    expect(ports(pg)[0]).toBe('members');
    pg = type(pg, 'sudo firewall-cmd --add-port=27017/tcp');
    expect(ports(pg)[0]).toBe('everyone');
    pg = type(pg, 'sudo firewall-cmd --zone=internal --remove-port=27017/tcp');
    // The members are in the internal zone, and the public zone takes everyone else.
    expect(ports(pg)[0]).toBe('outsiders');
    pg = type(pg, 'sudo firewall-cmd --zone=internal --remove-source=10.0.0.12');
    expect(ports(pg)[0]).toEqual({ except: [1] });
    pg = type(pg, 'sudo firewall-cmd --panic-on');
    expect(ports(pg)).toEqual(['blocked', 'blocked', 'blocked']);
    expect(ports(type(pg, 'sudo systemctl stop firewalld'))[0]).toBe('everyone');
  });

  it("doesn't change the playground it looks at", () => {
    const pg = PLAYGROUNDS['three-servers-firewalld']!();
    const before = JSON.stringify(pg);
    all(pg);
    expect(JSON.stringify(pg)).toBe(before);
  });
});

describe('time passing with nothing typed', () => {
  it('elects a primary about 10 seconds after rs.initiate()', () => {
    let pg = type(PLAYGROUNDS['three-servers-replset-ready']!(), 'mongosh --quiet');
    expect(all(pg).map((s) => s.role)).toEqual([null, null, null]);
    pg = exec(pg, INITIATE, clockOf(pg) + 1).playground;
    const from = clockOf(pg);
    const roles = [0, 1, 3, 9, 13].map((t) =>
      all(catchUp(pg, from + t))
        .map((s) => s.role)
        .join(' '),
    );
    expect(roles).toEqual([
      'SECONDARY STARTUP2 STARTUP2',
      'SECONDARY STARTUP2 STARTUP2',
      'SECONDARY SECONDARY SECONDARY',
      'SECONDARY SECONDARY SECONDARY',
      'PRIMARY SECONDARY SECONDARY',
    ]);
  });

  it('elects the same primary in one step or second by second', () => {
    let pg = type(PLAYGROUNDS['three-servers-replset-ready']!(), 'mongosh --quiet');
    pg = exec(pg, INITIATE, clockOf(pg) + 1).playground;
    const from = clockOf(pg);
    let bySecond = pg;
    for (let t = 1; t <= 40; t++) bySecond = catchUp(bySecond, from + t);
    expect(bySecond).toEqual(catchUp(pg, from + 40));
  });

  it('shows the role only while mongod runs in the set', () => {
    let pg = type(PLAYGROUNDS['three-servers-replset-ready']!(), 'mongosh --quiet', INITIATE);
    pg = catchUp(pg, clockOf(pg) + 60);
    pg = type(focusServer(type(pg, 'exit'), 2), 'sudo systemctl stop mongod');
    expect(serverStatus(pg, 2)).toMatchObject({ mongod: 'stopped', role: null });

    pg = type(pg, "sudo sed -i 's/rs0/rs1/' /etc/mongod.conf", 'sudo systemctl start mongod');
    expect(serverStatus(pg, 2)).toMatchObject({ mongod: 'running', role: null });
  });

  it('takes out a firewall rule whose --timeout has run out', () => {
    let pg = PLAYGROUNDS['three-servers-firewalld']!();
    pg = type(pg, 'sudo firewall-cmd --add-port=27017/tcp --timeout=30');
    expect(serverStatus(pg, 0).port).toBe('closed');
    expect(serverStatus(catchUp(pg, clockOf(pg) + 20), 0).port).toBe('closed');
    expect(serverStatus(catchUp(pg, clockOf(pg) + 31), 0).port).toBe('blocked');
  });

  it('returns the same playground when nothing in it moves', () => {
    const pg = PLAYGROUNDS['one-server']!();
    expect(catchUp(pg, START + 500)).toBe(pg);
    const set = type(PLAYGROUNDS['three-servers-replset-ready']!(), 'mongosh --quiet', INITIATE);
    expect(catchUp(set, clockOf(set))).toBe(set);
  });
});

describe('a member taken out of the set', () => {
  it('answers hello like a mongod without a config', () => {
    let pg = type(PLAYGROUNDS['three-servers-replset-ready']!(), 'mongosh --quiet', INITIATE);
    pg = catchUp(pg, clockOf(pg) + 30);
    pg = type(pg, 'rs.remove("mongodb2.example.net:27017")', 'exit');
    pg = type(focusServer(pg, 2), 'mongosh --quiet');
    expect(serverStatus(pg, 2).role).toBe('REMOVED');
    for (const line of ['db.hello()', 'db.isMaster()', 'rs.hello()']) {
      const out = exec(pg, line).output.map((l) => l.text.trim());
      expect(out).toContain("info: 'Does not have a valid replica set config',");
      expect(out).toContain('secondary: false,');
    }
  });
});
