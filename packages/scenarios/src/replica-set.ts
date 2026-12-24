import { createPlayground, exec, focusServer, queries } from '@playground/sim-core';
import type { Playground, Server } from '@playground/sim-core';
import {
  all,
  firewallAllows,
  LOOK,
  mongodStartedWith,
  ranInMongosh,
  replSetHealthy,
  restore,
  typed,
} from './checks';
import type { Docmap, Hint, HintContext, Verdict } from './define';
import { commandsOf, defineScenario, no, ok } from './define';

/** The deploy tutorial's names, and the lab's addresses for them. */
const NAMES = [0, 1, 2].map((k) => `mongodb${k}.example.net`);
const IPS = [0, 1, 2].map((k) => `10.0.0.1${k}`);
const SET = 'rs0';
const SUBNET = '10.0.0.0/24';
const NODES = [0, 1, 2].map((k) => ({ name: `mongodb${k}`, ip: IPS[k]!, firewalld: true }));

const server = (pg: Playground, k: number): Server => pg.servers[k]!;
const others = (k: number) => [0, 1, 2].filter((j) => j !== k);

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
  const from = others(c.server).find((j) => !firewallAllows(c.pg, j, c.server, 27017).ok)!;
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

/** The port isn't open to the other members here. Only what is left to do is typed. */
function closedHint(c: HintContext): Hint {
  const [source, port, reload] = ['rs-firewall', 'rs-firewall-port', 'rs-firewall-reload'].map(
    (id) => c.cmd(id)[0]!,
  );
  const zones = queries.zonesAfterReload(c.pg, c.server);
  const opened = zones.internal?.ports.includes('27017/tcp');
  const rest = opened ? [reload!] : [port!, reload!];
  const members = others(c.server).map((j) => queries.zoneAfterReload(c.pg, j, c.server)!);
  if (members.every((z) => z === 'internal')) {
    return {
      text: opened
        ? "The rules are saved, and the running firewall doesn't have them yet. Reload it:"
        : "The internal zone has the lab's subnet. Open 27017 there, then reload:",
      type: rest,
    };
  }
  const holder = Object.keys(zones).find((z) => zones[z]!.sources.includes(SUBNET));
  if (holder && holder !== 'internal') {
    return {
      text: `The lab's subnet is in the ${holder} zone here, and a source can only be in one zone. Move it to the internal zone, open 27017 there, and reload:`,
      type: [...c.cmd('rs-firewall-move'), ...rest],
    };
  }
  if (holder) {
    // Zones go by name, so one that has a member's own address can come before internal.
    const zone = members.find((z) => z !== 'internal')!;
    const taken = zones[zone]!.sources.map(
      (s) => `sudo firewall-cmd --permanent --zone=${zone} --remove-source=${s}`,
    );
    return {
      text: `The ${zone} zone here has another member's address, and it comes before the internal zone. Take the address out, then reload:`,
      type: [...taken, ...rest],
    };
  }
  return {
    text:
      c.why === 'runtime-only'
        ? 'The rule is in the running firewall only, so a reload or a reboot drops it. Add it with --permanent, then reload:'
        : "The firewall here turns the other members away. Put the lab's subnet in the internal zone, open 27017 there, and reload:",
    type: [source!, ...rest],
  };
}

/** The sed command that adds a line to a section of mongod.conf, indented as the section is. */
function addUnder(text: string, section: string, line: string): string {
  const indent = new RegExp(`^${section}:.*\\n([ \\t]+)`, 'm').exec(text)?.[1] ?? '  ';
  return `sudo sed -i 's/^${section}:/${section}:\\n${indent}${line}/' /etc/mongod.conf`;
}

const confText = (c: HintContext) =>
  server(c.pg, c.server).fs.files['/etc/mongod.conf']?.content ?? '';

/** `replication:` was uncommented, and nothing was put under it. */
const emptyReplication = (c: HintContext) =>
  /^replication:[ \t]*\n(?![ \t]+\S|replSetName)/m.test(confText(c));

/** The edit that gives mongod.conf the set's name, whatever it has under replication now. */
function nameHint(c: HintContext): Hint {
  const text = confText(c);
  const [uncomment] = c.cmd('rs-set-replsetname');
  if (/^\s+replSetName:/m.test(text)) {
    return {
      text: 'mongod.conf has another name for the set. The tutorial calls it rs0:',
      type: c.cmd('rs-reset-replsetname'),
    };
  }
  if (/^replication:/m.test(text)) {
    return {
      text: 'mongod.conf has a replication section without a name. Give the set its name, rs0:',
      type: [addUnder(text, 'replication', 'replSetName: "rs0"')],
    };
  }
  if (!/^#replication:/m.test(text)) {
    return {
      text: 'mongod.conf has no replication section. Add one that names the set rs0:',
      type: ['printf \'replication:\\n   replSetName: "rs0"\\n\' | sudo tee -a /etc/mongod.conf'],
    };
  }
  return {
    text: 'Uncomment replication in mongod.conf and give the set its name, rs0:',
    type: [uncomment!],
  };
}

/** The edit that has mongod listen on localhost and this member's name. */
function bindHint(c: HintContext): Hint {
  const text = confText(c);
  const value = `bindIp: localhost,${NAMES[c.server]}`;
  if (!/^\s+bindIp:/m.test(text)) {
    return {
      text: 'mongod.conf has no bindIp line, so mongod listens on localhost only. Add one with localhost and the hostname:',
      type: [
        /^net:/m.test(text)
          ? addUnder(text, 'net', value)
          : `printf 'net:\\n  ${value}\\n' | sudo tee -a /etc/mongod.conf`,
      ],
    };
  }
  if (/^\s+bindIp: 127\.0\.0\.1\s*(#.*)?$/m.test(text)) {
    return {
      text: 'mongod listens on localhost only. Add the hostname the other members will use:',
      type: forMember(c.cmd('rs-set-bindip'), c.server),
    };
  }
  const why =
    c.why === 'no-localhost'
      ? "bindIp has no localhost, so mongosh without options can't connect on this server."
      : c.why === 'unresolved'
        ? "bindIp names a host this server can't resolve, so mongod leaves it out."
        : "bindIp doesn't have this server's own name, so the other members can't connect.";
  return {
    text: `${why} Set it to localhost and the hostname:`,
    type: forMember(c.cmd('rs-reset-bindip'), c.server),
  };
}

/** The other members that mongosh hasn't connected to from this one, by name or address. */
const untested = (pg: Playground, k: number) =>
  others(k).filter((j) => {
    const host = `${NAMES[j]!.replaceAll('.', '\\.')}|${IPS[j]!.replaceAll('.', '\\.')}`;
    return !queries.ranInShell(server(pg, k), typed(`mongosh [^;&|]*(?:${host})`));
  });

/** The docs' test command from member k to each of the others. */
const testsFrom = (k: number, cmd: HintContext['cmd']) =>
  others(k).map((j) => cmd('rs-test-connections')[0]!.replace('mongodb1.example.net', NAMES[j]!));

/** Every other member answers on 27017 from here, and mongosh has connected to each of them. */
function connectionsTested(pg: Playground, k: number): Verdict {
  const deaf = others(k).find((j) => queries.reach(pg, k, j, 27017) !== 'ok');
  if (deaf !== undefined) return no(`unreachable:${NAMES[deaf]}`);
  return untested(pg, k).length ? no('not-tested') : ok;
}

const HOSTS = NAMES.map((n) => `${n}:27017`);
const memberHosts = (pg: Playground) =>
  queries.replicaSet(pg, SET)?.members.map((m) => m.host) ?? null;

/** The set has the docs' three members. */
function initiated(pg: Playground): Verdict {
  const hosts = memberHosts(pg);
  if (!hosts) return no('not-initiated');
  return hosts.sort().join() === HOSTS.join() ? ok : no('other-members');
}

/** rs.initiate() ran without the docs' three members: with no arguments it makes a set of one. */
function membersHint(c: HintContext): Hint {
  const hosts = memberHosts(c.pg)!;
  const { primary } = queries.replicaSet(c.pg, SET)!;
  const on = HOSTS.indexOf(primary ?? hosts[0]!);
  if (hosts.some((h) => !HOSTS.includes(h))) {
    return {
      text: "The set has other members than the tutorial's, and rs.initiate() runs only once. Press Reset to start the lab again.",
      type: [],
      where: 'mongosh',
    };
  }
  const [add] = c.cmd('rs-add-member');
  return {
    text: `rs.initiate() ran without all three members, and it runs only once. Add the others on ${NODES[on]!.name}, the primary:`,
    on,
    type: HOSTS.filter((h) => !hosts.includes(h)).map((h) =>
      add!.replace('mongodb3.example.net:27017', h),
    ),
    where: 'mongosh',
  };
}

/** mongod.conf is missing or can't be read, so there is nothing to edit yet. */
function configHint(c: HintContext): Hint | null {
  if (!queries.installed(server(c.pg, c.server), 'mongodb-org-server')) {
    return {
      text: "MongoDB isn't installed here any more. Install it again:",
      type: c.cmd('install-mongodb-org'),
    };
  }
  if (c.why === 'no-file') {
    return {
      text: 'mongod.conf is gone. Remove the package and install it again, which brings the file back:',
      type: restore(c, 'ls /etc/mongod.conf'),
    };
  }
  if (!c.why.startsWith('config-error:')) return null;
  return {
    text: `mongod.conf has a mistake that stops mongod from starting (${c.why.slice(13)}). Look for it and fix it. If you can't, remove the package and install it again, which brings back the original file:`,
    type: restore(c, 'cat /etc/mongod.conf'),
  };
}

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
      commands: (k, cmd) =>
        forMember(cmd('rs-set-hostname'), k).map((text) => ({ text, docs: 'rs-set-hostname' })),
      check: (pg, k) => (server(pg, k).hostname === NAMES[k] ? ok : no('unset')),
      hint: (c) => ({
        text: `Name this server ${NAMES[c.server]}, the member name the tutorial uses:`,
        type: forMember(c.cmd('rs-set-hostname'), c.server),
      }),
    },
    {
      id: 'name-resolution',
      title: "Resolve the members' names",
      docs: ['rs-connectivity', 'rs-name-resolution'],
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
        for (const j of others(k)) {
          const v = firewallAllows(pg, j, k, 27017);
          if (!v.ok) return v;
        }
        return ok;
      },
      hint: (c) => (c.why === 'denied' ? deniedHint(c) : closedHint(c)),
    },
    {
      id: 'replica-set-name',
      title: 'Name the replica set',
      docs: ['rs-set-replsetname'],
      servers: 'all',
      check: replSetNameInFile,
      // An empty section stops mongod from starting too, but a name is all it needs.
      hint: (c) => (emptyReplication(c) ? null : configHint(c)) ?? nameHint(c),
    },
    {
      id: 'bind-ip',
      title: 'Listen on the hostname too',
      docs: ['rs-set-bindip', 'rs-hostnames'],
      servers: 'all',
      commands: (k, cmd) =>
        forMember(cmd('rs-set-bindip'), k).map((text) => ({ text, docs: 'rs-set-bindip' })),
      check: bindIpInFile,
      hint: (c) => configHint(c) ?? bindHint(c),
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
        const broken = configHint(c);
        if (broken) return broken;
        if (c.why === 'failed') {
          return {
            text: "mongod didn't start with the new settings. Its status or the end of its log has the reason: fix that and restart. If you can't, remove the package and install it again. That brings back the original mongod.conf, for you to edit once more:",
            type: restore(c, ...LOOK),
          };
        }
        const conf = queries.mongodConfig(server(c.pg, c.server));
        const port = conf?.ok ? (conf.options.get('net.port') ?? '27017') : '27017';
        if (port !== '27017') {
          return {
            text: `mongod.conf has port ${port}, and the tutorial uses the default, 27017. Change it back, then restart:`,
            type: [
              "sudo sed -i 's/port: .*/port: 27017/' /etc/mongod.conf",
              ...c.cmd('rs-restart-mongod'),
            ],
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
      together: true,
      commands: (k, cmd) =>
        testsFrom(k, cmd).map((text) => ({ text, docs: 'rs-test-connections' })),
      check: connectionsTested,
      hint: (c) => {
        if (c.why.startsWith('unreachable:')) {
          const host = c.why.slice(12);
          return {
            text: `${host} doesn't answer on 27017 from here. On ${host}, check the firewall, bindIp and restart steps.`,
            type: [`mongosh --host ${host} --port 27017`],
          };
        }
        const left = testsFrom(c.server, c.cmd).filter((_, i) =>
          untested(c.pg, c.server).includes(others(c.server)[i]!),
        );
        return {
          text: 'From this member, connect to each of the others. Leave each mongosh with exit:',
          type: left.flatMap((line) => [line, ...c.cmd('mongosh-disconnect')]),
        };
      },
    },
    {
      id: 'connect',
      title: 'Connect mongosh to mongodb0',
      docs: ['rs-connect-mongosh'],
      check: (pg) => (queries.mongoshAtHome(pg, 0) || initiated(pg).ok ? ok : no('not-connected')),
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
      hint: (c) =>
        c.why === 'other-members'
          ? membersHint(c)
          : {
              text: 'Initiate the set with its three members, by hostname, from mongodb0 only:',
              type: c.cmd('rs-initiate'),
              where: 'mongosh',
            },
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
      docs: ['rs-no-access-control', 'rs-security-checklist'],
      read: true,
    },
  ],
  proof: (pg) => {
    const { members, primary } = queries.replicaSet(pg, SET)!;
    const names = members.map((m) => m.host.split('.')[0]!);
    const second = names.filter((_, i) => members[i]!.host !== primary);
    const first = names.find((_, i) => members[i]!.host === primary);
    return `${SET}: ${first} is PRIMARY, ${second.join(' and ')} are SECONDARY`;
  },
});
