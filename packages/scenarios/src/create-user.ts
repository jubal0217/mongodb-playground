import { queries } from '@playground/sim-core';
import type { Playground, Server } from '@playground/sim-core';
import {
  addUnder,
  confText,
  configHint,
  LOOK,
  mongodStartedWith,
  readable,
  restore,
  startFirst,
} from './checks';
import type { Hint, HintContext, Verdict } from './define';
import { defineScenario, no, ok } from './define';
import { withMongodb } from './start';

const NODES = [{ name: 'mongodb0', ip: '10.0.0.10', hostname: 'mongodb0.example.net' }];

/** The two users of the docs' tutorials, with the roles they get there. */
const ADMIN = {
  user: 'myUserAdmin',
  db: 'admin',
  roles: [
    { role: 'userAdminAnyDatabase', db: 'admin' },
    { role: 'readWriteAnyDatabase', db: 'admin' },
  ],
};
const TESTER = {
  user: 'myTester',
  db: 'test',
  roles: [
    { role: 'readWrite', db: 'test' },
    { role: 'read', db: 'reporting' },
  ],
};
type Wanted = typeof ADMIN;

const server = (pg: Playground, k: number): Server => pg.servers[k]!;

/**
 * A user there was, or has to be. Users can't be read while mongod is stopped or its settings are
 * wrong, so a step for one also counts as done when a later one shows the user was there.
 */
function userThere(pg: Playground, k: number, want: Wanted): Verdict {
  const sv = server(pg, k);
  const found = queries.users(sv).filter((u) => u.user === want.user);
  const own = found.find((u) => u.db === want.db);
  if (!own) return no(found[0] ? `other-database:${found[0].db}` : 'missing');
  const has = want.roles.every((r) => own.roles.some((x) => x.role === r.role && x.db === r.db));
  return has ? ok : no('roles');
}

const loggedIn = (pg: Playground, k: number, { user, db }: Wanted): Verdict =>
  queries.users(server(pg, k)).some((u) => u.user === user && u.db === db && u.loggedIn)
    ? ok
    : no('not-logged-in');

/** Access control is on, or mongod.conf has it for the next start. */
const secured = (pg: Playground, k: number): boolean =>
  queries.mongodOptions(server(pg, k))?.['security.authorization'] === 'enabled';

const authorizationInFile = (pg: Playground, k: number): Verdict => {
  const v = readable(pg, k);
  if (!v.ok) return v;
  const conf = queries.mongodConfig(server(pg, k));
  return conf?.ok && conf.options.get('security.authorization') === 'enabled' ? ok : no('missing');
};

/** The user can't be asked for: mongod is stopped on the way to access control. */
const between = (pg: Playground, k: number): boolean =>
  !server(pg, k).mongod && queries.usersInDataDirectory(server(pg, k)).length > 0;

/** mongod is stopped, or is past that: a restart is all it needs with the setting in the file. */
const stopped = (pg: Playground, k: number): Verdict =>
  secured(pg, k) || between(pg, k) || authorizationInFile(pg, k).ok ? ok : no('running');

/** A session that may do this: with access control on, one logged in as the user administrator. */
function asAdmin(c: HintContext, type: string[], text: string): Hint {
  const sess = server(c.pg, c.server).mongosh;
  if (!secured(c.pg, c.server) || sess?.login?.user === ADMIN.user) {
    return { text, type, where: 'mongosh' };
  }
  const lost = forgotten(c, ADMIN);
  if (lost) return lost;
  return {
    text: `Only a user administrator may do this now, so log in as ${ADMIN.user} first. ${text}`,
    type: [...c.cmd('user-log-in-admin'), ...type],
  };
}

function userHint(c: HintContext, want: Wanted, id: string): Hint {
  const db = c.why.startsWith('other-database:') ? c.why.slice(15) : null;
  if (db) {
    return asAdmin(
      c,
      [`use ${db}`, `db.dropUser("${want.user}")`, ...c.cmd(id)],
      `${want.user} was created in the ${db} database, and the next steps log in to ${want.db}. Drop that user, and create it in ${want.db}:`,
    );
  }
  if (c.why === 'roles') {
    const roles = want.roles.map((r) => `{ role: "${r.role}", db: "${r.db}" }`).join(', ');
    return asAdmin(
      c,
      [`use ${want.db}`, `db.updateUser("${want.user}", { roles: [ ${roles} ] })`],
      `${want.user} is there without all of the tutorial's roles. Give it both:`,
    );
  }
  return asAdmin(
    c,
    c.cmd(id),
    `Go to the ${want.db} database and create ${want.user} there. mongosh asks for a password you choose:`,
  );
}

function authorizationHint(c: HintContext): Hint {
  const broken = configHint(c);
  if (broken) return broken;
  const text = confText(c);
  if (/^\s+authorization:/m.test(text)) {
    return {
      text: 'authorization takes enabled or disabled, and nothing else. Set it to enabled:',
      type: ["sudo sed -i 's/authorization:.*/authorization: enabled/' /etc/mongod.conf"],
    };
  }
  if (/^security:/m.test(text)) {
    return {
      text: 'The security section has no authorization line yet. Add it, indented:',
      type: [addUnder(text, 'security', 'authorization: enabled')],
    };
  }
  return /^#security:/m.test(text)
    ? {
        text: 'Uncomment security in mongod.conf and turn authorization on under it:',
        type: c.cmd('user-set-authorization'),
      }
    : {
        text: 'mongod.conf has no security section. Add one that turns authorization on:',
        type: ["printf 'security:\\n  authorization: enabled\\n' | sudo tee -a /etc/mongod.conf"],
      };
}

/**
 * The way on when a password was wrong more than once: another try, or a new password. Changing
 * the user administrator's takes a start without access control, as on a real server.
 */
function forgotten(c: HintContext, { user, db }: Wanted): Hint | null {
  const found = queries.users(server(c.pg, c.server)).find((u) => u.user === user && u.db === db);
  if ((found?.wrongPasswords ?? 0) < 2) return null;
  const change = `db.changeUserPassword("${user}", passwordPrompt())`;
  if (user !== ADMIN.user) {
    return asAdmin(
      c,
      [`use ${db}`, change],
      `The password of ${user} was wrong again. If you don't remember it, give ${user} a new one:`,
    );
  }
  return {
    text: `The password was wrong again. If you don't remember it, start mongod without access control, and give ${user} a new one. The steps after that turn access control on again:`,
    type: [
      "sudo sed -i 's/authorization: enabled/authorization: disabled/' /etc/mongod.conf",
      'sudo systemctl restart mongod',
      ...c.cmd('user-connect'),
      `use ${db}`,
      change,
    ],
  };
}

export const createUser = defineScenario({
  id: 'create-user',
  title: 'Create a user and turn on access control',
  version: '9.0',
  docmap: 'create-user.yaml',
  nodes: NODES,
  start: withMongodb(NODES),
  steps: [
    {
      id: 'who-may-do-what',
      title: 'Who may do what now',
      docs: ['user-access-control', 'user-security-checklist'],
      read: true,
    },
    {
      id: 'connect',
      title: 'Connect to mongod',
      docs: ['user-connect'],
      check: (pg, k) =>
        queries.mongoshAtHome(pg, k) || queries.usersInDataDirectory(server(pg, k)).length
          ? ok
          : no('not-connected'),
      hint: (c) =>
        startFirst(c) ?? { text: 'Connect to mongod on this server:', type: c.cmd('user-connect') },
    },
    {
      id: 'create-admin',
      title: 'Create the user administrator',
      docs: ['user-create-admin'],
      check: (pg, k) => (between(pg, k) ? ok : userThere(pg, k, ADMIN)),
      hint: (c) => startFirst(c) ?? userHint(c, ADMIN, 'user-create-admin'),
    },
    {
      id: 'shut-down',
      title: 'Shut mongod down',
      docs: ['user-shutdown'],
      check: stopped,
      hint: (c) => ({
        text: 'Stop mongod from mongosh. The connection ends with it:',
        type: c.cmd('user-shutdown'),
        where: 'mongosh',
      }),
    },
    {
      id: 'turn-on-access-control',
      title: 'Turn on access control',
      docs: ['user-set-authorization'],
      check: (pg, k) => (secured(pg, k) ? ok : authorizationInFile(pg, k)),
      hint: authorizationHint,
    },
    {
      id: 'start-again',
      title: 'Start mongod again',
      docs: ['user-start-mongod'],
      check: (pg, k) =>
        mongodStartedWith(pg, k, { options: { 'security.authorization': 'enabled' } }),
      hint: (c) => {
        if (c.why === 'failed') {
          return {
            text: "mongod didn't start. Its status or the end of its log has the reason: fix that and start it again. If you can't, remove the package and install it again, which brings back the original mongod.conf:",
            type: restore(c, ...LOOK),
          };
        }
        return c.why === 'old-config'
          ? {
              text: 'mongod.conf has access control on, but mongod read the file before. Restart it:',
              type: ['sudo systemctl restart mongod'],
            }
          : { text: 'Start mongod with access control:', type: c.cmd('user-start-mongod') };
      },
    },
    {
      id: 'without-a-login',
      title: 'Try it without a login',
      docs: ['user-connect-again', 'user-show-dbs'],
      check: (pg, k) =>
        queries.refused(server(pg, k)).some((r) => !r.user) ? ok : no('not-tried'),
      hint: (c) => {
        const stopped = startFirst(c);
        if (stopped) return stopped;
        const sess = server(c.pg, c.server).mongosh;
        return sess && !sess.login
          ? {
              text: 'Ask for the list of databases, without a login:',
              type: c.cmd('user-show-dbs'),
              where: 'mongosh',
            }
          : {
              text: 'Connect without a name or password, and ask for the list of databases:',
              type: [
                ...(sess ? c.cmd('mongosh-disconnect') : []),
                ...c.cmd('user-connect-again'),
                ...c.cmd('user-show-dbs'),
              ],
            };
      },
    },
    {
      id: 'log-in',
      title: 'Log in as the user administrator',
      docs: ['user-log-in-admin'],
      check: (pg, k) => loggedIn(pg, k, ADMIN),
      hint: (c) =>
        startFirst(c) ??
        forgotten(c, ADMIN) ?? {
          text: `Connect as ${ADMIN.user}, and type the password you chose:`,
          type: c.cmd('user-log-in-admin'),
        },
    },
    {
      id: 'create-tester',
      title: 'Create a user with fewer rights',
      docs: ['user-create-tester'],
      check: (pg, k) => userThere(pg, k, TESTER),
      hint: (c) => startFirst(c) ?? userHint(c, TESTER, 'user-create-tester'),
    },
    {
      id: 'log-in-tester',
      title: 'Log in as that user',
      docs: ['user-log-in-tester'],
      check: (pg, k) => loggedIn(pg, k, TESTER),
      hint: (c) =>
        startFirst(c) ??
        forgotten(c, TESTER) ?? {
          text: `Connect as ${TESTER.user}, with the password you chose for it. It was created in test, so it logs in there:`,
          type: c.cmd('user-log-in-tester'),
        },
    },
    {
      id: 'insert',
      title: 'Insert a document',
      docs: ['user-insert'],
      check: (pg, k) =>
        queries.documentCount(server(pg, k), 'test', 'foo') ? ok : no('no-document'),
      hint: (c) => asTester(c, 'test', c.cmd('user-insert'), 'Insert a document in test:'),
    },
    {
      id: 'past-the-roles',
      title: "Try what the roles don't allow",
      docs: ['user-try-reporting'],
      check: (pg, k) =>
        queries.refused(server(pg, k)).some((r) => r.user === TESTER.user && r.command === 'insert')
          ? ok
          : no('not-tried'),
      hint: (c) =>
        asTester(
          c,
          'reporting',
          c.cmd('user-try-reporting').slice(1),
          `${TESTER.user} may only read in reporting. Try to insert there:`,
        ),
    },
  ],
  proof: (pg) => {
    const names = queries.users(server(pg, 0)).map((u) => `${u.user} (${u.db})`);
    return `access control is on, with the users ${names.join(' and ')}`;
  },
});

/** A command to type as myTester, in one of its databases. */
function asTester(c: HintContext, db: string, type: string[], text: string): Hint {
  const stop = startFirst(c);
  if (stop) return stop;
  const sess = server(c.pg, c.server).mongosh;
  const use = sess?.db === db ? [] : [`use ${db}`];
  return sess?.login?.user === TESTER.user
    ? { text, type: [...use, ...type], where: 'mongosh' }
    : {
        text: `Log in as ${TESTER.user} first. ${text}`,
        type: [...c.cmd('user-log-in-tester'), ...(db === 'test' ? [] : [`use ${db}`]), ...type],
      };
}
