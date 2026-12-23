import { createPlayground, exec, focusServer, queries } from '@playground/sim-core';
import type { Playground, Server } from '@playground/sim-core';
import {
  all,
  firewallAllows,
  mongodStartedWith,
  ranInMongosh,
  replSetHealthy,
  typed,
} from './checks';
import type { Docmap, Hint, HintContext, Verdict } from './define';
import { commandsOf, defineScenario, no, ok } from './define';

/** The deploy tutorial's names, and the lab's addresses for them. */
const NAMES = [0, 1, 2].map((k) => `mongodb${k}.example.net`);
const IPS = [0, 1, 2].map((k) => `10.0.0.1${k}`);
const SET = 'rs0';
const NODES = [0, 1, 2].map((k) => ({ name: `mongodb${k}`, ip: IPS[k]!, firewalld: true }));

const server = (pg: Playground, k: number): Server => pg.servers[k]!;

/** Doc map commands, written for mongodb0, rewritten for member k. */
const forMember = (lines: string[], k: number) =>
  lines.map((l) => l.replaceAll('mongodb0.example.net', NAMES[k]!));

/**
 * Where the module starts: three servers from the KVM image with firewalld running, each with
 * MongoDB installed from the install page's steps and mongod running as a standalone. The
 * hostnames aren't set yet. Setting up takes lab time, so the lab is built twice: the second time
 * it starts early by that much, and the learner's clock begins at the time asked for.
 */
function start(docmap: Docmap, at: { start: number; seed?: number } = { start: 0 }): Playground {
  const build = (t: number) => {
    let pg = createPlayground({ servers: NODES, at: 0, start: t, seed: at.seed });
    const setup = [
      `${commandsOf(docmap, 'configure-repository').join('\n')} > /dev/null`,
      `${commandsOf(docmap, 'install-mongodb-org').join('\n')} -q`,
      ...commandsOf(docmap, 'start-mongod'),
    ];
    for (const k of [0, 1, 2]) {
      pg = focusServer(pg, k);
      for (const line of setup) pg = exec(pg, line).playground;
      // The module starts with a clean shell: what set it up isn't the learner's history.
      server(pg, k).shell.history = [];
      server(pg, k).shell.status = 0;
    }
    return focusServer(pg, 0);
  };
  const first = build(at.start);
  return build(at.start - first.clock);
}

/** Each member resolves every member's name to its address (the first line for a name wins). */
function resolves(pg: Playground, k: number): Verdict {
  const first = NAMES.map((name) => queries.hostsEntry(server(pg, k), name)[0]);
  // A line with the wrong address goes first: lines added after it would never be read.
  const wrong = first.findIndex((ip, j) => ip !== undefined && ip !== IPS[j]);
  if (wrong >= 0) return no(`wrong:${NAMES[wrong]}`);
  const missing = first.indexOf(undefined);
  return missing >= 0 ? no(`missing:${NAMES[missing]}`) : ok;
}

function replSetNameInFile(pg: Playground, k: number): Verdict {
  const conf = queries.mongodConfig(server(pg, k));
  if (!conf) return no('no-file');
  if (!conf.ok) return no(`config-error:${conf.stderr[0] ?? ''}`);
  return conf.options.get('replication.replSetName') === SET ? ok : no('missing');
}

/** mongod.conf binds localhost and this member's address, by name or number. */
function bindIpInFile(pg: Playground, k: number): Verdict {
  const sv = server(pg, k);
  const conf = queries.mongodConfig(sv);
  if (!conf) return no('no-file');
  if (!conf.ok) return no(`config-error:${conf.stderr[0] ?? ''}`);
  const addrs = queries.bindAddresses(sv, conf.options);
  if (addrs.includes('0.0.0.0')) return ok;
  if (addrs.includes(null)) return no('unresolved');
  if (!addrs.includes('127.0.0.1')) return no(addrs.includes(sv.ip) ? 'no-localhost' : 'missing');
  return addrs.includes(sv.ip) ? ok : no('missing');
}

/** The port is open on this server, but something else in its firewall turns a member away. */
function deniedHint(c: HintContext): Hint {
  const from = [0, 1, 2].find(
    (j) => j !== c.server && !firewallAllows(c.pg, j, c.server, 27017).ok,
  )!;
  const by = queries.firewallDenies(c.pg, from, c.server, 27017);
  if (by === 'panic') {
    return {
      text: 'The firewall here is in panic mode, which drops every packet. Turn it off:',
      type: ['sudo firewall-cmd --panic-off'],
    };
  }
  if (by === 'other') {
    return {
      text: `Port 27017 is open here, but a direct rule or a policy still turns ${NAMES[from]} away. Find it in these lists, remove it with --permanent, and reload:`,
      type: ['sudo firewall-cmd --direct --get-all-rules', 'sudo firewall-cmd --list-all-policies'],
    };
  }
  return {
    text: `Port 27017 is open in the ${by.zone} zone, but a rich rule there turns ${NAMES[from]} away. Remove the rule and reload:`,
    type: [
      `sudo firewall-cmd --permanent --zone=${by.zone} --remove-rich-rule='${by.rule}'`,
      ...c.cmd('rs-firewall-reload'),
    ],
  };
}

/** Every other member answers on 27017 from here, and a mongosh --host command was typed here. */
function connectionsTested(pg: Playground, k: number): Verdict {
  for (const j of [0, 1, 2]) {
    if (j !== k && queries.reach(pg, k, j, 27017) !== 'ok') return no(`unreachable:${NAMES[j]}`);
  }
  return queries.ranInShell(server(pg, k), typed('mongosh [^;&|]*--host[= ]\\S+'))
    ? ok
    : no('not-tested');
}

/** rs.initiate() ran with the docs' three members. */
function initiated(pg: Playground): Verdict {
  const set = queries.replicaSet(pg, SET);
  if (!set) return no('not-initiated');
  const hosts = set.members.map((m) => m.host).sort();
  return hosts.join() === NAMES.map((n) => `${n}:27017`).join() ? ok : no('other-members');
}

const configError = (c: HintContext) =>
  c.why.startsWith('config-error:')
    ? `mongod.conf has a mistake that stops mongod from starting (${c.why.slice(13)}). Look at the file with cat /etc/mongod.conf and fix that first.`
    : null;

export const replicaSet = defineScenario({
  id: 'replica-set',
  title: 'Deploy a replica set',
  version: '9.0',
  docmap: 'replica-set.yaml',
  nodes: NODES,
  start,
  steps: [
    {
      id: 'set-hostname',
      title: "Set the server's hostname",
      docs: ['rs-set-hostname', 'rs-hostnames'],
      servers: 'all',
      check: (pg, k) => (server(pg, k).hostname === NAMES[k] ? ok : no('unset')),
      hint: (c) => ({
        text: `Name this server ${NAMES[c.server]}, the member name the tutorial uses, so the prompt says which one you're on:`,
        type: forMember(c.cmd('rs-set-hostname'), c.server),
      }),
    },
    {
      id: 'name-resolution',
      title: "Resolve the members' names",
      docs: ['rs-connectivity', 'rs-name-resolution', 'rs-fix-hosts-line'],
      servers: 'all',
      check: resolves,
      hint: (c) => {
        const name = c.why.slice(c.why.indexOf(':') + 1);
        if (c.why.startsWith('wrong:')) {
          return {
            text: `/etc/hosts already has a line for ${name} with another address, and the first line for a name wins. Remove that line, then add the members' lines:`,
            // The doc map's line removes mongodb1's entry; the same for the name at fault.
            type: [
              ...c
                .cmd('rs-fix-hosts-line')
                .map((l) => l.replace('mongodb1\\.example\\.net', name.replaceAll('.', '\\.'))),
              ...c.cmd('rs-name-resolution'),
            ],
          };
        }
        return {
          text: "Each member must reach the others by name. With no DNS for these names, add them to this server's /etc/hosts:",
          type: c.cmd('rs-name-resolution'),
        };
      },
    },
    {
      id: 'firewall',
      title: 'Open 27017 to the other members',
      docs: ['rs-connectivity', 'rs-firewall', 'rs-firewall-port', 'rs-firewall-reload'],
      servers: 'all',
      check: (pg, k) => {
        for (const j of [0, 1, 2]) {
          if (j === k) continue;
          const v = firewallAllows(pg, j, k, 27017);
          if (!v.ok) return v;
        }
        return ok;
      },
      hint: (c) => {
        if (c.why === 'denied') return deniedHint(c);
        return {
          text:
            c.why === 'runtime-only'
              ? 'The rule is in the running firewall only, so a reload or a reboot drops it. Add it with --permanent, then reload:'
              : "The firewall here turns the other members away. Put the lab's subnet in the internal zone, open 27017 there, and reload:",
          type: [
            ...c.cmd('rs-firewall'),
            ...c.cmd('rs-firewall-port'),
            ...c.cmd('rs-firewall-reload'),
          ],
        };
      },
    },
    {
      id: 'replica-set-name',
      title: 'Name the replica set',
      docs: ['rs-set-replsetname'],
      servers: 'all',
      check: replSetNameInFile,
      hint: (c) =>
        configError(c)
          ? { text: configError(c)!, type: ['cat /etc/mongod.conf'] }
          : {
              text: 'Uncomment replication in mongod.conf and give the set its name, rs0:',
              type: c.cmd('rs-set-replsetname'),
            },
    },
    {
      id: 'bind-ip',
      title: 'Listen on the hostname too',
      docs: ['rs-set-bindip', 'rs-hostnames', 'rs-reset-bindip'],
      servers: 'all',
      check: bindIpInFile,
      hint: (c) => {
        const err = configError(c);
        if (err) return { text: err, type: ['cat /etc/mongod.conf'] };
        if (c.why === 'no-localhost' || c.why === 'unresolved') {
          return {
            text:
              c.why === 'no-localhost'
                ? 'bindIp has no localhost, so mongosh on this server could no longer connect. Set it to localhost and the hostname:'
                : "bindIp names a host this server can't resolve, so mongod won't start. Set it to localhost and the hostname:",
            type: forMember(c.cmd('rs-reset-bindip'), c.server),
          };
        }
        return {
          text: 'mongod listens on localhost only. Add the hostname the other members will use:',
          type: forMember(c.cmd('rs-set-bindip'), c.server),
        };
      },
    },
    {
      id: 'restart',
      title: 'Restart mongod',
      docs: ['rs-restart-mongod'],
      servers: 'all',
      check: (pg, k) =>
        mongodStartedWith(pg, k, {
          replSetName: SET,
          listens: ['127.0.0.1:27017', `${IPS[k]}:27017`],
        }),
      hint: (c) => {
        if (c.why === 'failed') {
          return {
            text: "mongod didn't start with the new settings. Its status shows the last log lines; fix what they name, then restart:",
            type: ['systemctl status mongod', ...c.cmd('rs-restart-mongod')],
          };
        }
        return {
          text:
            c.why === 'old-config'
              ? 'mongod.conf has the new settings, but mongod read the file when it started and still runs with the old ones. Restart it:'
              : 'Start mongod with the new settings:',
          type: c.cmd('rs-restart-mongod'),
        };
      },
    },
    {
      id: 'test-connections',
      title: 'Test the connections',
      docs: ['rs-test-connections', 'rs-connectivity'],
      servers: 'all',
      check: connectionsTested,
      hint: (c) => {
        if (c.why.startsWith('unreachable:')) {
          const host = c.why.slice(12);
          return {
            text: `${host} doesn't answer on 27017 from here. On ${host}, check the firewall, bindIp and restart steps.`,
            type: [`mongosh --host ${host} --port 27017`],
          };
        }
        const others = [0, 1, 2].filter((j) => j !== c.server);
        const test = c.cmd('rs-test-connections')[0]!;
        return {
          text: 'From this member, connect to each of the others. Leave each mongosh with exit:',
          type: others.flatMap((j) => [test.replace('mongodb1.example.net', NAMES[j]!), 'exit']),
        };
      },
    },
    {
      id: 'connect',
      title: 'Connect mongosh to mongodb0',
      docs: ['rs-connect-mongosh'],
      check: (pg) => (server(pg, 0).mongosh || initiated(pg).ok ? ok : no('not-connected')),
      hint: (c) => ({
        text: 'Start mongosh on mongodb0, which connects to its own mongod:',
        type: c.cmd('rs-connect-mongosh'),
      }),
    },
    {
      id: 'initiate',
      title: 'Initiate the replica set',
      docs: ['rs-initiate', 'rs-hostnames'],
      check: initiated,
      hint: (c) => ({
        text:
          c.why === 'other-members'
            ? "The set was initiated with other members than the tutorial's. rs.initiate() runs once; start again from a fresh lab to follow the docs."
            : 'Initiate the set with its three members, by hostname, from mongodb0 only:',
        type: c.cmd('rs-initiate'),
        where: 'mongosh',
      }),
    },
    {
      id: 'view-config',
      title: 'View the configuration',
      docs: ['rs-view-config'],
      check: ranInMongosh(/\brs\.conf\(\s*\)/),
      hint: (c) => ({
        text: 'Look at the configuration rs.initiate() made:',
        type: c.cmd('rs-view-config'),
        where: 'mongosh',
      }),
    },
    {
      id: 'ensure-primary',
      title: 'Find the primary',
      docs: ['rs-ensure-primary'],
      check: all((pg) => replSetHealthy(pg, SET, 3), ranInMongosh(/\brs\.status\(\s*\)/)),
      hint: (c) => {
        const looked = queries.ranInMongosh(server(c.pg, 0), /\brs\.status\(\s*\)/);
        const electing = c.why === 'no-primary' || c.why === 'syncing';
        return {
          text: !looked
            ? 'See which member is primary. The members elect one about ten seconds after rs.initiate(), so a first look may show none yet:'
            : electing
              ? 'The members are still electing a primary. Look again:'
              : 'See which member is primary:',
          type: c.cmd('rs-ensure-primary'),
          where: 'mongosh',
        };
      },
    },
    {
      id: 'no-access-control',
      title: 'No access control yet',
      docs: ['rs-no-access-control'],
      read: true,
    },
  ],
});
