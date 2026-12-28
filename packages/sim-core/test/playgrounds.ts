import { createPlayground, exec } from '../src';
import type { Playground } from '../src';

/** Tuesday 8 December 2026, 09:00 UTC. */
export const START = Date.UTC(2026, 11, 8, 9, 0, 0) / 1000;

const servers = [0, 1, 2].map((k) => ({
  name: `mongodb${k}`,
  ip: `10.0.0.1${k}`,
  hostname: `mongodb${k}.example.net`,
}));

/** Playgrounds the transcripts can start from, by the name in their `#playground:` line. */
export const PLAYGROUNDS: Record<string, () => Playground> = {
  'one-server': () => createPlayground({ servers: servers.slice(0, 1), at: 0, start: START }),
  'fresh-server': () =>
    createPlayground({ servers: [{ name: 'mongodb0', ip: '10.0.0.10' }], at: 0, start: START }),
  laptop: () => createPlayground({ servers: servers.slice(0, 1), start: START }),
  'laptop-three-servers': () => createPlayground({ servers, start: START }),
  'three-servers': () => createPlayground({ servers, at: 0, start: START }),
  /** Three servers with firewalld running and their hostnames set, without MongoDB. */
  'three-servers-firewalld': () =>
    createPlayground({
      servers: servers.map((s) => ({ ...s, firewalld: true })),
      at: 0,
      start: START,
    }),
  'laptop-three-servers-firewalld': () =>
    createPlayground({ servers: servers.map((s) => ({ ...s, firewalld: true })), start: START }),
};

const REPO =
  "printf '[mongodb-org-9.0]\\nname=MongoDB Repository\\nbaseurl=https://repo.mongodb.org/yum/redhat/9/mongodb-org/9.0/x86_64/\\ngpgcheck=1\\nenabled=1\\ngpgkey=https://pgp.mongodb.com/server-9.asc\\n' | sudo tee /etc/yum.repos.d/mongodb-org-9.0.repo > /dev/null";

/** The replica set tutorial's servers before "Connect mongosh to one of the mongod instances". */
function replicaSetReady(closed?: number): Playground {
  let pg = createPlayground({
    servers: servers.map((s) => ({ ...s, firewalld: true })),
    at: 0,
    start: START,
  });
  servers.forEach((s, k) => {
    pg.at = k;
    for (const line of [
      REPO,
      'sudo yum install -y -q mongodb-org',
      "printf '10.0.0.10 mongodb0.example.net\\n10.0.0.11 mongodb1.example.net\\n10.0.0.12 mongodb2.example.net\\n' | sudo tee -a /etc/hosts > /dev/null",
      ...(k === closed
        ? []
        : [
            'sudo firewall-cmd -q --permanent --zone=internal --add-source=10.0.0.0/24',
            'sudo firewall-cmd -q --permanent --zone=internal --add-port=27017/tcp',
            'sudo firewall-cmd -q --reload',
          ]),
    ]) {
      pg = exec(pg, line).playground;
    }
    // The replica set tutorial's two mongod.conf edits.
    const conf = pg.servers[k]!.fs.files['/etc/mongod.conf']!;
    conf.content = conf.content
      .replace('bindIp: 127.0.0.1', `bindIp: localhost,${s.hostname}`)
      .replace('#replication:', 'replication:\n  replSetName: "rs0"');
    pg = exec(pg, 'sudo systemctl start mongod').playground;
    pg = exec(pg, 'clear').playground;
  });
  pg.at = 0;
  return pg;
}

PLAYGROUNDS['three-servers-replset-ready'] = () => replicaSetReady();
/** The same, but mongodb1 skipped the Connectivity step's firewall commands. */
PLAYGROUNDS['three-servers-replset-mongodb1-closed'] = () => replicaSetReady(1);

/** One server with MongoDB installed and mongod running, without access control. */
PLAYGROUNDS.standalone = () => {
  let pg = createPlayground({ servers: servers.slice(0, 1), at: 0, start: START });
  for (const line of [
    REPO,
    'sudo yum install -y -q mongodb-org',
    'sudo systemctl start mongod',
    'clear',
  ])
    pg = exec(pg, line).playground;
  return pg;
};
