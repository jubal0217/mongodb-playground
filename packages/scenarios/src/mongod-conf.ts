import { queries } from '@playground/sim-core';
import type { Playground, Server } from '@playground/sim-core';
import {
  addUnder,
  confText,
  configHint,
  LOOK,
  mongodStartedWith,
  ranInMongosh,
  readable,
  restore,
  startFirst,
  typed,
} from './checks';
import type { Command, Hint, HintContext, Verdict } from './define';
import { defineScenario, no, ok } from './define';
import { openMongosh } from './progress';
import { withMongodb } from './start';

const NODES = [{ name: 'mongodb0', ip: '10.0.0.10', hostname: 'mongodb0.example.net' }];
const PORT = '27018';
const SLOW = '200';
const WANTED = { options: { 'net.port': PORT, 'operationProfiling.slowOpThresholdMs': SLOW } };

const TYPO = /^\s+prot:/m;

const server = (pg: Playground, k: number): Server => pg.servers[k]!;

/** What mongod says of the mistake the lab asks for. */
const MISTAKE = /^Unrecognized option: \S+\.prot$/;

/** The reason was looked up: journalctl or systemctl status showed it. */
const looked = (pg: Playground, k: number): boolean =>
  queries.reasonsSeen(server(pg, k)).some((r) => MISTAKE.test(r));

/** The mistake has been made: mongod met it at a start. */
const broken = (pg: Playground, k: number): boolean =>
  looked(pg, k) || queries.logged(server(pg, k), 'mongod.service', MISTAKE);

/** A step before the mistake stays done from the moment it is in the file. */
const until =
  (check: (pg: Playground, k: number) => Verdict) =>
  (pg: Playground, k: number): Verdict =>
    broken(pg, k) || TYPO.test(server(pg, k).fs.files['/etc/mongod.conf']?.content ?? '')
      ? ok
      : check(pg, k);

const inFile =
  (path: string, value: string) =>
  (pg: Playground, k: number): Verdict => {
    const v = readable(pg, k);
    if (!v.ok) return v;
    const conf = queries.mongodConfig(server(pg, k));
    return conf?.ok && conf.options.get(path) === value ? ok : no('missing');
  };

function portHint(c: HintContext): Hint {
  if (/^\s+port: 27017\s*$/m.test(confText(c))) {
    return { text: 'Change the port in mongod.conf to 27018:', type: c.cmd('conf-set-port') };
  }
  return /^\s+port:/m.test(confText(c))
    ? {
        text: 'mongod.conf has another port. The next steps use 27018:',
        type: c.cmd('conf-reset-port'),
      }
    : {
        text: 'mongod.conf has no port line. Add one under net:',
        type: [
          /^net:/m.test(confText(c))
            ? addUnder(confText(c), 'net', `port: ${PORT}`)
            : `printf 'net:\\n  port: ${PORT}\\n' | sudo tee -a /etc/mongod.conf`,
        ],
      };
}

/** An operationProfiling section without settings, or with a threshold that isn't a number. */
const HALF_DONE = /^operationProfiling:[ \t]*\n(?![ \t]+\S)|^\s+slowOpThresholdMs:(?!\s*\d+\s*$)/m;

/** What is wrong with a file mongod can't read: the lab's own setting, half typed, or anything. */
const fileHint = (c: HintContext): Hint | null =>
  c.why.startsWith('config-error:') && HALF_DONE.test(confText(c)) ? slowHint(c) : configHint(c);

function slowHint(c: HintContext): Hint {
  const text = confText(c);
  if (/^\s+slowOpThresholdMs:/m.test(text)) {
    return {
      text: 'mongod.conf has another threshold. Set it to 200:',
      type: ["sudo sed -i 's/slowOpThresholdMs:.*/slowOpThresholdMs: 200/' /etc/mongod.conf"],
    };
  }
  if (/^operationProfiling:/m.test(text)) {
    return {
      text: 'The operationProfiling section has no threshold yet. Add it, indented:',
      type: [addUnder(text, 'operationProfiling', `slowOpThresholdMs: ${SLOW}`)],
    };
  }
  return /^#operationProfiling:/m.test(text)
    ? {
        text: 'Uncomment operationProfiling and put the threshold under it, indented:',
        type: c.cmd('conf-set-slow'),
      }
    : {
        text: 'mongod.conf has no operationProfiling section. Add one:',
        type: [
          `printf 'operationProfiling:\\n  slowOpThresholdMs: ${SLOW}\\n' | sudo tee -a /etc/mongod.conf`,
        ],
      };
}

/** mongosh connected on the new port, and asked mongod what it runs with once more. */
function checkedAgain(pg: Playground, k: number): Verdict {
  const sv = server(pg, k);
  const connected = queries.ranInShell(sv, typed(`mongosh [^;&|]*(?:--port[ =]|:)${PORT}`));
  if (!connected) return no('not-connected');
  const asked = sv.worked.mongosh.filter((l) => /\b(getCmdLineOpts|serverCmdLineOpts)\b/.test(l));
  return asked.length > 1 ? ok : no('not-asked');
}

export const mongodConf = defineScenario({
  id: 'mongod-conf',
  title: 'Change the settings in mongod.conf',
  version: '9.0',
  docmap: 'mongod-conf.yaml',
  nodes: NODES,
  start: withMongodb(NODES),
  steps: [
    {
      id: 'where-settings-are',
      title: 'Where the settings are',
      docs: ['conf-file', 'conf-use'],
      read: true,
    },
    {
      id: 'view-file',
      title: 'Look at the file',
      docs: ['conf-view'],
      check: (pg, k) =>
        queries.ranInShell(server(pg, k), typed('(?:cat|head|tail|grep) [^;&|]*/etc/mongod\\.conf'))
          ? ok
          : no('not-run'),
      hint: (c) => {
        const v = readable(c.pg, c.server);
        const gone = !v.ok && v.why === 'no-file' && configHint({ ...c, why: v.why });
        return gone || { text: "Print mongod's settings file:", type: c.cmd('conf-view') };
      },
    },
    {
      id: 'view-running',
      title: 'See what mongod runs with',
      docs: ['conf-running', 'conf-connect'],
      commands: connectAnd('conf-connect', 'conf-running'),
      check: ranInMongosh(/\b(getCmdLineOpts|serverCmdLineOpts)\b/),
      hint: (c) =>
        startFirst(c) ??
        (queries.mongoshAtHome(c.pg, c.server)
          ? {
              text: 'Ask the running mongod for the settings it started with:',
              type: c.cmd('conf-running'),
              where: 'mongosh',
            }
          : {
              text: 'Connect, and ask the running mongod for the settings it started with:',
              type: [openMongosh(server(c.pg, c.server)), ...c.cmd('conf-running')],
            }),
    },
    {
      id: 'change-port',
      title: 'Change the port',
      docs: ['conf-set-port'],
      check: until(inFile('net.port', PORT)),
      hint: (c) => fileHint(c) ?? portHint(c),
    },
    {
      id: 'add-setting',
      title: 'Add a setting',
      docs: ['conf-set-slow'],
      check: until(inFile('operationProfiling.slowOpThresholdMs', SLOW)),
      hint: (c) => fileHint(c) ?? slowHint(c),
    },
    {
      id: 'restart',
      title: 'Restart mongod',
      docs: ['conf-restart'],
      check: until((pg, k) => mongodStartedWith(pg, k, WANTED)),
      hint: (c) =>
        fileHint(c) ??
        (c.why === 'failed'
          ? {
              text: "mongod didn't start. Its status or the end of its log has the reason: fix that and restart. If you can't, remove the package and install it again, which brings back the original mongod.conf:",
              type: restore(c, ...LOOK),
            }
          : {
              text: 'mongod reads the file only when it starts. Restart it:',
              type: c.cmd('conf-restart'),
            }),
    },
    {
      id: 'check-settings',
      title: 'Check the new settings',
      docs: ['conf-running-again', 'conf-connect-port'],
      commands: connectAnd('conf-connect-port', 'conf-running-again'),
      check: until(checkedAgain),
      hint: (c) => {
        const stopped = startFirst(c);
        if (stopped) return stopped;
        const open = server(c.pg, c.server).mongosh?.target?.port === Number(PORT);
        return c.why === 'not-connected' || !open
          ? {
              text: 'mongod listens on 27018 now, and mongosh looks for it on 27017. Name the port, then ask again:',
              type: [...c.cmd('conf-connect-port'), ...c.cmd('conf-running-again')],
            }
          : {
              text: 'Ask mongod again what it runs with, and compare:',
              type: c.cmd('conf-running-again'),
              where: 'mongosh',
            };
      },
    },
    {
      id: 'make-a-typo',
      title: 'Make a typo on purpose',
      docs: ['conf-typo', 'conf-typo-restart'],
      onPurpose: true,
      check: (pg, k) => (broken(pg, k) ? ok : no('not-broken')),
      hint: (c) =>
        TYPO.test(confText(c))
          ? {
              text: 'The typo is in the file. Restart mongod to see what it does with it:',
              type: c.cmd('conf-typo-restart'),
            }
          : {
              text: 'Turn port into prot in mongod.conf, and restart:',
              type: [...c.cmd('conf-typo'), ...c.cmd('conf-typo-restart')],
            },
    },
    {
      id: 'find-the-reason',
      title: 'Find the reason',
      docs: ['conf-journal'],
      onPurpose: true,
      check: (pg, k) => (looked(pg, k) ? ok : no('not-looked')),
      hint: (c) =>
        queries.mongodFailed(c.pg, c.server)
          ? {
              text: "The restart printed nothing, but mongod isn't running. The journal has what it said:",
              type: c.cmd('conf-journal'),
            }
          : {
              text: 'The journal still has what mongod said about the typo. Look for it there:',
              type: ['sudo journalctl -u mongod | grep Unrecognized'],
            },
    },
    {
      id: 'put-it-right',
      title: 'Put it right',
      docs: ['conf-fix-typo', 'conf-fix-restart'],
      onPurpose: true,
      check: (pg, k) => {
        if (!broken(pg, k)) return no('no-mistake');
        const v = readable(pg, k);
        return v.ok ? mongodStartedWith(pg, k, WANTED) : v;
      },
      hint: (c) => {
        if (c.why === 'no-mistake') {
          return {
            text: 'The typo comes first. Make it, and restart:',
            type: [...c.cmd('conf-typo'), ...c.cmd('conf-typo-restart')],
          };
        }
        const text = confText(c);
        const [fix, restart] = [c.cmd('conf-fix-typo'), c.cmd('conf-fix-restart')];
        if (TYPO.test(text)) {
          return { text: 'Turn prot back into port, and restart:', type: [...fix, ...restart] };
        }
        const broke = fileHint(c);
        if (broke) return broke;
        if (!new RegExp(`^\\s+port: ${PORT}\\s*$`, 'm').test(text)) {
          const h = portHint(c);
          return { ...h, type: [...h.type, ...restart] };
        }
        if (!new RegExp(`^\\s+slowOpThresholdMs: ${SLOW}\\s*$`, 'm').test(text)) {
          const h = slowHint(c);
          return { ...h, type: [...h.type, ...restart] };
        }
        return c.why === 'failed'
          ? {
              text: "mongod.conf is readable again, and mongod still doesn't start. Look for the reason:",
              type: restore(c, ...LOOK),
            }
          : { text: 'The file is right again. Restart mongod:', type: restart };
      },
    },
  ],
  proof: (pg) => {
    const sv = server(pg, 0);
    const slow = queries.mongodOptions(sv)?.['operationProfiling.slowOpThresholdMs'];
    return `mongod listens on ${queries.mongodListens(sv).join(', ')} and logs operations slower than ${slow} ms`;
  },
});

/** A step's commands when it starts with opening mongosh: that entry's, then the step's own. */
function connectAnd(connect: string, command: string) {
  return (_: number, cmd: HintContext['cmd']): Command[] =>
    [connect, command].flatMap((docs) => cmd(docs).map((text) => ({ text, docs })));
}
