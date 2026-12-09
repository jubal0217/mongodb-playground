import { describe, expect, it } from 'vitest';
import type { Playground, Server } from '../src';
import { exec } from '../src';
import { PLAYGROUNDS } from './playgrounds';

const REPO =
  "printf '[mongodb-org-9.0]\\nname=MongoDB Repository\\nbaseurl=https://repo.mongodb.org/yum/redhat/9/mongodb-org/9.0/x86_64/\\ngpgcheck=1\\nenabled=1\\ngpgkey=https://pgp.mongodb.com/server-9.asc\\n' | sudo tee /etc/yum.repos.d/mongodb-org-9.0.repo > /dev/null";

function run(pg: Playground, ...lines: string[]): Playground {
  for (const l of lines) pg = exec(pg, l).playground;
  return pg;
}

const installed = () =>
  run(PLAYGROUNDS['one-server']!(), REPO, 'sudo yum install -y -q mongodb-org');
const server = (pg: Playground) => pg.servers[0]! as Server;
const log = (pg: Playground) => server(pg).fs.files['/var/log/mongodb/mongod.log']!.content;
const entries = (pg: Playground) =>
  log(pg)
    .split('\n')
    .filter(Boolean)
    .map(
      (l) =>
        JSON.parse(l) as { s: string; id: number; msg: string; attr?: Record<string, unknown> },
    );

describe('mongod.log', () => {
  it('is mongod 9.0.9 starting with the shipped config', () => {
    const pg = run(installed(), 'sudo systemctl start mongod');
    const e = entries(pg);
    expect(e[0]!.msg).toBe('***** SERVER RESTARTED *****');
    const starting = e.find((x) => x.id === 4615611)!;
    expect(starting.attr).toMatchObject({
      pid: server(pg).mongod!.pid,
      port: 27017,
      dbPath: '/var/lib/mongo',
      host: 'mongodb0.example.net',
    });
    // The real line from the recorded run, with the same file.
    expect(e.find((x) => x.id === 21951)!.attr).toEqual({
      options: {
        config: '/etc/mongod.conf',
        net: { bindIp: '127.0.0.1', port: 27017 },
        processManagement: { timeZoneInfo: '/usr/share/zoneinfo' },
        storage: { dbPath: '/var/lib/mongo' },
        systemLog: { destination: 'file', logAppend: true, path: '/var/log/mongodb/mongod.log' },
      },
    });
    expect(e.filter((x) => x.id === 23015).map((x) => x.attr!.address)).toEqual([
      '127.0.0.1:27017',
      '/tmp/mongodb-27017.sock',
    ]);
    expect(e.some((x) => x.msg === 'Waiting for connections')).toBe(true);
    expect(server(pg).fs.files['/var/lib/mongo/WiredTiger']).toBeDefined();
    expect(server(pg).fs.files['/var/lib/mongo/mongod.lock']!.content).toBe(
      `${server(pg).mongod!.pid}\n`,
    );
  });

  it('warns about THP defrag and max_ptes_none on the image, and not after the docs unit', () => {
    const before = entries(run(installed(), 'sudo systemctl start mongod'));
    const warned = (e: typeof before) =>
      e.filter((x) => x.s === 'W').map((x) => String(x.attr?.sysfsFile ?? x.msg));
    expect(warned(before)).toEqual([
      'Access control is not enabled for the database. Read and write access to data and configuration is unrestricted',
      '/sys/kernel/mm/transparent_hugepage/defrag',
      '/sys/kernel/mm/transparent_hugepage/khugepaged/max_ptes_none',
    ]);
    const after = run(
      installed(),
      'echo defer+madvise | sudo tee /sys/kernel/mm/transparent_hugepage/defrag',
      'echo 0 | sudo tee /sys/kernel/mm/transparent_hugepage/khugepaged/max_ptes_none',
      'sudo systemctl start mongod',
    );
    expect(warned(entries(after))).toHaveLength(1);
  });

  it('listens on a name from /etc/hosts, and warns about a name it cannot resolve', () => {
    const conf = (bind: string) =>
      `printf 'systemLog:\\n  destination: file\\n  logAppend: true\\n  path: /var/log/mongodb/mongod.log\\nstorage:\\n  dbPath: /var/lib/mongo\\nnet:\\n  port: 27017\\n  bindIp: ${bind}\\n' | sudo tee /etc/mongod.conf > /dev/null`;
    const unresolved = entries(
      run(installed(), conf('localhost,mongodb9.example.net'), 'sudo systemctl start mongod'),
    );
    expect(unresolved.find((x) => x.id === 23021)!.attr).toEqual({
      peer: {
        code: 7,
        codeName: 'HostNotFound',
        errmsg:
          'Could not find address for mongodb9.example.net:27017: SocketException: resolve :: caused by :: Host not found (authoritative)',
      },
    });
    const pg = run(
      installed(),
      "echo '10.0.0.10 mongodb0.example.net' | sudo tee -a /etc/hosts > /dev/null",
      conf('localhost,mongodb0.example.net'),
      'sudo systemctl start mongod',
    );
    expect(server(pg).mongod!.listen).toEqual(['127.0.0.1:27017', '10.0.0.10:27017']);
  });

  it('keeps the settings it started with until a restart', () => {
    const pg = run(
      installed(),
      'sudo systemctl start mongod',
      "printf 'replication:\\n  replSetName: rs0\\n' | sudo tee -a /etc/mongod.conf > /dev/null",
    );
    expect(server(pg).mongod!.options['replication.replSetName']).toBeUndefined();
    const restarted = run(pg, 'sudo systemctl restart mongod');
    expect(server(restarted).mongod!.options['replication.replSetName']).toBe('rs0');
  });

  it('logs the reason when the data directory is missing, and exits 100', () => {
    const pg = run(
      installed(),
      "printf 'systemLog:\\n  destination: file\\n  path: /var/log/mongodb/mongod.log\\nstorage:\\n  dbPath: /data/db\\n' | sudo tee /etc/mongod.conf > /dev/null",
      'sudo systemctl start mongod',
    );
    const err = entries(pg).find((x) => x.s === 'E')!;
    expect(err.attr!.error).toBe(
      "NonExistentPath: Data directory /data/db not found. Create the missing directory or specify another path using (1) the --dbpath command line option, or (2) by adding the 'storage.dbPath' option in the configuration file.",
    );
    expect(server(pg).systemd.units['mongod.service']!.exitStatus).toBe(100);
  });
});
