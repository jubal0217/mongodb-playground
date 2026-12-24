import { createPlayground, queries } from '@playground/sim-core';
import type { Playground, Server } from '@playground/sim-core';
import {
  all,
  LOOK,
  mongodStartedWith,
  packageInstalled,
  ranInMongosh,
  ranInShell,
  repoConfigured,
  restore,
  selinuxPolicyInstalled,
  typed,
} from './checks';
import type { Docmap, Hint, HintContext } from './define';
import { defineScenario, no, ok } from './define';

/** The build packages the SELinux policy page lists under Before You Begin. */
const POLICY_BUILD = ['git', 'make', 'checkpolicy', 'policycoreutils', 'selinux-policy-devel'];

/** systemctl status for mongod, with or without options such as -l or -n 20. */
const STATUS =
  'systemctl\\s+(?:-\\S+\\s+(?:\\d+\\s+)?)*status\\s+(?:-\\S+\\s+(?:\\d+\\s+)?)*mongod(?:\\.service)?';

const server = (pg: Playground, k: number): Server => pg.servers[k]!;

const MAKEFILE = '/mongodb-selinux/Makefile';

/** Where the learner's own clone of the policy is, if anywhere. One made with sudo is root's. */
function clone(pg: Playground, k: number): string | null {
  const { fs, shell } = server(pg, k);
  const make = Object.keys(fs.files).find(
    (p) => p.endsWith(MAKEFILE) && fs.files[p]!.owner === shell.user,
  );
  return make ? make.slice(0, -'/Makefile'.length) : null;
}

const atHome = ({ pg, server: k }: HintContext) => {
  const { cwd, home } = server(pg, k).shell;
  return cwd === home;
};

/** A command to run in the policy's clone, after the cd that leads there, if one is needed. */
function goTo({ pg, server: k }: HintContext, dir: string, command: string): string[] {
  const { cwd, home } = server(pg, k).shell;
  if (cwd === dir) return [command];
  const to = dir === `${cwd}/mongodb-selinux` ? 'mongodb-selinux' : dir.replace(`${home}/`, '~/');
  return [`cd ${to}`, command];
}

function repoHint(c: HintContext): Hint {
  const write = c.cmd('configure-repository');
  const found = queries.mongodbRepo(server(c.pg, c.server));
  const file = !found.ok && found.file ? found.file : '/etc/yum.repos.d/mongodb-org-9.0.repo';
  switch (c.why) {
    case 'rhel10':
      return {
        text: `${file} has the RHEL 10 baseurl: the page opens on the RHEL 10 tab, and this server runs RHEL 9. Write the RHEL 9 tab's file over it:`,
        type: write,
      };
    case 'other-release':
      return {
        text: `${file} points at another MongoDB release. Write the 9.0 file for RHEL 9:`,
        type: write,
      };
    case 'gpgkey':
      return {
        text: `The gpgkey line in ${file} names ${!found.ok && found.gpgkey ? found.gpgkey : 'another key'}. MongoDB 9.0's key is server-9.asc. Write the file again:`,
        type: write,
      };
    case 'disabled':
      return {
        text: `${file} sets enabled=0, so dnf skips it. Write the file again:`,
        type: write,
      };
    case 'no-gpgcheck':
      return {
        text: `${file} turns gpgcheck off. The docs keep it on. Write the file again:`,
        type: write,
      };
    default:
      return {
        text: "Add MongoDB's repository. The page has you paste its RHEL 9 tab into the file with an editor. No editor works in the lab yet, so printf and sudo tee write the same text:",
        type: write,
      };
  }
}

export const install = defineScenario({
  id: 'install',
  title: 'Install MongoDB Community on RHEL 9',
  version: '9.0',
  docmap: 'install.yaml',
  nodes: [{ name: 'mongodb0', ip: '10.0.0.10', hostname: 'mongodb0.example.net' }],
  start: (_docmap: Docmap, at = { start: 0 }) =>
    createPlayground({
      servers: [{ name: 'mongodb0', ip: '10.0.0.10', hostname: 'mongodb0.example.net' }],
      at: 0,
      start: at.start,
      seed: at.seed,
    }),
  steps: [
    {
      id: 'about-this-task',
      title: 'Localhost binding and ulimit',
      docs: ['localhost-binding', 'review-ulimit'],
      read: true,
    },
    {
      id: 'check-platform',
      title: 'Check the platform',
      docs: ['platform-support', 'supported-platforms-linux'],
      read: true,
    },
    {
      id: 'configure-repository',
      title: 'Configure the repository',
      docs: ['configure-repository'],
      check: repoConfigured,
      hint: repoHint,
    },
    {
      id: 'install-mongodb',
      title: 'Install MongoDB Community Server',
      docs: ['install-mongodb-org'],
      check: packageInstalled('mongodb-org'),
      hint: (c) => ({
        text: "Install MongoDB's packages with yum:",
        type: c.cmd('install-mongodb-org'),
      }),
    },
    {
      id: 'default-directories',
      title: 'Where the data and logs go',
      docs: ['default-directories'],
      read: true,
    },
    {
      id: 'selinux-prerequisites',
      title: "Install the policy's build packages",
      docs: ['selinux-prerequisites', 'configure-selinux'],
      optional: true,
      group: 'SELinux policy',
      check: packageInstalled(...POLICY_BUILD),
      hint: (c) => ({
        text: 'The SELinux policy is built on the server. Install what the build needs:',
        type: c.cmd('selinux-prerequisites'),
      }),
    },
    {
      id: 'selinux-enforcement',
      title: 'Check that SELinux enforces',
      docs: ['selinux-enforcement', 'configure-selinux'],
      optional: true,
      group: 'SELinux policy',
      check: ranInShell('getenforce'),
      hint: (c) => ({ text: 'See which mode SELinux is in:', type: c.cmd('selinux-enforcement') }),
    },
    {
      id: 'selinux-download',
      title: 'Download the policy',
      docs: ['selinux-download'],
      optional: true,
      group: 'SELinux policy',
      check: (pg, k) =>
        clone(pg, k) || queries.selinuxPolicyInstalled(server(pg, k)) ? ok : no('not-cloned'),
      hint: (c) => {
        const { fs, shell } = server(c.pg, c.server);
        const get = atHome(c) ? c.cmd('selinux-download') : ['cd', ...c.cmd('selinux-download')];
        return fs.files[shell.home + MAKEFILE]
          ? {
              text: "The clone in your home directory belongs to root, so you can't build in it. Remove it, and clone again without sudo:",
              type: ['sudo rm -rf ~/mongodb-selinux', ...get],
            }
          : { text: 'Clone the policy into your home directory:', type: get };
      },
    },
    {
      id: 'selinux-build',
      title: 'Build the policy',
      docs: ['selinux-build'],
      optional: true,
      group: 'SELinux policy',
      check: (pg, k) =>
        `${clone(pg, k)}/build/targeted/mongodb.pp` in server(pg, k).fs.files ||
        queries.selinuxPolicyInstalled(server(pg, k))
          ? ok
          : no('not-built'),
      hint: (c) => {
        const dir = clone(c.pg, c.server);
        return {
          text: 'Build the policy in the clone:',
          type: dir ? goTo(c, dir, c.cmd('selinux-build')[1]!) : c.cmd('selinux-build'),
        };
      },
    },
    {
      id: 'selinux-apply',
      title: 'Apply the policy',
      docs: ['selinux-apply'],
      optional: true,
      group: 'SELinux policy',
      check: selinuxPolicyInstalled,
      hint: (c) => {
        const dir = clone(c.pg, c.server);
        return {
          text: 'Install the policy you built. This changes SELinux, so it needs root:',
          type: goTo(c, dir ?? '~/mongodb-selinux', c.cmd('selinux-apply')[0]!),
        };
      },
    },
    {
      id: 'verify-installation',
      title: 'Check the installed version',
      docs: ['verify-installation'],
      check: ranInShell('mongod --version'),
      hint: (c) => ({
        text: 'Ask mongod which version is installed:',
        type: c.cmd('verify-installation'),
      }),
    },
    {
      id: 'start-mongod',
      title: 'Start MongoDB',
      docs: ['start-mongod'],
      check: (pg, k) => mongodStartedWith(pg, k),
      hint: (c) =>
        c.why === 'failed'
          ? {
              text: "mongod's last start failed. Its status or the end of its log has the reason: fix that and start it again. If you can't, remove the package and install it again, which brings back the original mongod.conf:",
              type: [...restore(c, ...LOOK), ...c.cmd('start-mongod')],
            }
          : { text: 'Start the mongod service:', type: c.cmd('start-mongod') },
    },
    {
      id: 'verify-mongod-running',
      title: 'Check that it runs',
      docs: ['verify-mongod-running'],
      check: all(ranInShell(STATUS), (pg, k) => mongodStartedWith(pg, k)),
      hint: (c) => ({ text: "Check the service's status:", type: c.cmd('verify-mongod-running') }),
    },
    {
      id: 'enable-on-boot',
      title: 'Start it at boot',
      docs: ['enable-mongod-on-boot'],
      check: (pg, k) =>
        queries.unitEnabled(server(pg, k), 'mongod.service') ? ok : no('disabled'),
      hint: (c) => ({
        text: 'Have systemd start mongod when the server boots:',
        type: c.cmd('enable-mongod-on-boot'),
      }),
    },
    {
      id: 'connect',
      title: 'Connect with mongosh',
      docs: ['begin-using-mongodb'],
      check: (pg, k) =>
        queries.ranInShell(server(pg, k), typed('mongosh(?![^;&|]*--(?:nodb|version|help))'))
          ? ok
          : no('not-connected'),
      hint: (c) => {
        const listens = queries.mongodListens(server(c.pg, c.server));
        const port = listens[0]?.split(':').at(-1) ?? '27017';
        const type = c.cmd('begin-using-mongodb');
        return port === '27017'
          ? { text: 'Connect to mongod on this server:', type }
          : {
              text: `mongod listens on port ${port} here, and mongosh looks for it on 27017. Name the port:`,
              type: type.map((l) => `${l} --port ${port}`),
            };
      },
    },
    {
      id: 'check-server-status',
      title: 'Check the server status',
      docs: ['check-server-status'],
      check: ranInMongosh(/\bserverStatus\b/),
      hint: (c) => ({
        text: 'Ask mongod for its status. none: 1 leaves out the long sections:',
        type: c.cmd('check-server-status'),
        where: 'mongosh',
      }),
    },
  ],
  proof: (pg) => {
    const [version] = server(pg, 0).rpm['mongodb-org-server']!.evr.split('-');
    return `mongod ${version}, listening on ${queries.mongodListens(server(pg, 0)).join(', ')}`;
  },
});
