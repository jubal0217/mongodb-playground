import upstream from '../../../../content/upstream/mongodb-selinux.json';
import { resolvePath } from '../fs';
import { umaskFor } from '../image';
import type { Server } from '../playground';
import type { Call, Cmd } from '../shell/run';
import { allowed, primaryGroup, W, X } from '../users';
import { SEMODULE_DENIED } from './selinux';

/**
 * GNU make 4.3, for the one Makefile the install page runs: MongoDB's SELinux policy. Its
 * recipes are acted out with the output recorded in an AlmaLinux 9.8 container (make, and the
 * selinux-policy-devel Makefile it calls; fixtures/reference/mongodb-selinux). Other Makefiles
 * get a dim line.
 */

const MAKEFILE = upstream.files.Makefile.text;
const DEVEL = '/usr/share/selinux/devel/Makefile';
const PP = 'build/targeted/mongodb.pp';
const INSTALLED = '/usr/share/selinux/targeted/mongodb.pp';

/** The Makefile line a recipe line is on, for make's "[Makefile:25: target]" errors. */
const lineOf = (text: string) => MAKEFILE.split('\n').findIndex((l) => l.includes(text)) + 1;

export const make: Cmd = (c) => {
  const host = c.s.host;
  const cwd = resolvePath(host, '.');
  const targets = c.argv.slice(1).filter((a) => !a.startsWith('-'));
  const file = ['GNUmakefile', 'makefile', 'Makefile']
    .map((n) => host.fs.files[`${cwd}/${n}`])
    .find(Boolean);
  if (!file) {
    c.err(
      targets.length
        ? `make: *** No rule to make target '${targets[0]}'.  Stop.\n`
        : 'make: *** No targets specified and no makefile found.  Stop.\n',
    );
    return 2;
  }
  if (file.content !== MAKEFILE) {
    c.info("(the lab's make runs the Makefile of MongoDB's SELinux policy, mongodb-selinux)");
    return 1;
  }
  for (const t of targets.length ? targets : ['default']) {
    const status =
      t === 'default'
        ? build(c, true)
        : t === 'install'
          ? install(c)
          : t === 'uninstall'
            ? uninstall(c)
            : undefined;
    if (status === undefined) {
      if (t === 'clean') {
        c.info(
          "(the lab doesn't act out make clean; remove the build directory with rm -rf build)",
        );
        return 1;
      }
      c.err(`make: *** No rule to make target '${t}'.  Stop.\n`);
      return 2;
    }
    if (status !== 0) return status;
  }
  return 0;
};

/** The default target: the policy package, built by selinux-policy-devel's Makefile. */
function build(c: Call, asked: boolean): number {
  const host = c.s.host;
  const cwd = resolvePath(host, '.');
  if (host.fs.files[`${cwd}/${PP}`]) {
    if (asked) c.out("make: Nothing to be done for 'default'.\n");
    return 0;
  }
  const dir = host.fs.dirs[`${cwd}/selinux`];
  if (!dir || !allowed(host, dir, c.user, W | X)) {
    c.info('(the lab expects a checkout you own: clone it without sudo, then run make in it)');
    return 1;
  }
  c.out('(cd selinux; make -f /usr/share/selinux/devel/Makefile)\n');
  c.out(`make[1]: Entering directory '${cwd}/selinux'\n`);
  if (!host.fs.files[DEVEL]) {
    c.err(`make[1]: ${DEVEL}: No such file or directory\n`);
    c.err(`make[1]: *** No rule to make target '${DEVEL}'.  Stop.\n`);
    c.out(`make[1]: Leaving directory '${cwd}/selinux'\n`);
    c.err(`make: *** [Makefile:${lineOf('(cd selinux; make')}: ${PP}] Error 2\n`);
    c.note(
      'selinux-policy-devel provides the Makefile the policy build uses. Install the packages the docs list first: sudo yum install git make checkpolicy policycoreutils selinux-policy-devel',
    );
    return 2;
  }
  c.out('Compiling targeted mongodb module\n');
  c.out('Creating targeted mongodb.pp policy package\n');
  c.out('rm tmp/mongodb.mod.fc tmp/mongodb.mod\n');
  c.out(`make[1]: Leaving directory '${cwd}/selinux'\n`);
  c.out('mkdir -p build/targeted\n');
  c.out('mv selinux/mongodb.pp build/targeted/\n');
  const own = { owner: c.user, group: primaryGroup(host, c.user) };
  const mode = 0o777 & ~umaskFor(c.user);
  for (const d of ['selinux/tmp', 'build', 'build/targeted']) {
    host.fs.dirs[`${cwd}/${d}`] = { ...own, mode };
  }
  host.fs.files[`${cwd}/${PP}`] = {
    ...own,
    content: '',
    mode: 0o666 & ~umaskFor(c.user),
    size: upstream.policyPackageBytes,
  };
  return 0;
}

function install(c: Call): number {
  const built = build(c, false);
  if (built !== 0) return built;
  const host = c.s.host as Server;
  const cwd = resolvePath(host, '.');
  c.out(`cp ${PP} ${INSTALLED}\n`);
  const target = host.fs.dirs['/usr/share/selinux/targeted'];
  if (c.user !== 'root' && (!target || !allowed(host, target, c.user, W))) {
    c.err(`cp: cannot create regular file '${INSTALLED}': Permission denied\n`);
    c.err(`make: *** [Makefile:${lineOf('\tcp build/')}: install] Error 1\n`);
    c.note('Installing a policy module needs root: sudo make install, as the docs show.');
    return 2;
  }
  host.fs.files[INSTALLED] = {
    content: '',
    owner: 'root',
    group: 'root',
    mode: 0o644,
    size: host.fs.files[`${cwd}/${PP}`]!.size ?? upstream.policyPackageBytes,
  };
  c.out('/usr/sbin/semodule --priority 200 --store targeted --install ' + INSTALLED + '\n');
  const mods = host.selinux.modules;
  if (!mods.mongodb?.includes(200)) {
    mods.mongodb = [200, ...(mods.mongodb ?? [])];
    if (mods.mongodb.includes(100)) {
      c.err(
        'libsemanage.semanage_direct_install_info: Overriding mongodb module at lower priority 100 with module at priority 200.\n',
      );
    }
  }
  fixfiles(c);
  c.out('/sbin/restorecon -R /var/lib/mongo || true\n');
  c.out('/sbin/restorecon -R /run/mongodb || true\n');
  c.s.playground.clock += 20;
  return 0;
}

/**
 * fixfiles on a terminal runs restorecon with -p, which ends with a newline (setfiles.c); the
 * package that isn't installed gets fixfiles' own "not found" on stderr first.
 */
function fixfiles(c: Call): void {
  c.out('/sbin/fixfiles -R mongodb-enterprise-server restore || true\n');
  c.err('mongodb-enterprise-server not found\n');
  c.out('\n');
  c.out('/sbin/fixfiles -R mongodb-org-server restore || true\n');
  c.out('\n');
}

function uninstall(c: Call): number {
  const host = c.s.host as Server;
  c.out('/usr/sbin/semodule --store targeted --priority 200 --remove mongodb\n');
  if (c.user !== 'root') {
    c.err(SEMODULE_DENIED.replace('semodule:', '/usr/sbin/semodule:'));
    c.err(`make: *** [Makefile:${lineOf('--priority 200 --remove')}: uninstall] Error 1\n`);
    return 2;
  }
  host.selinux.modules.mongodb = (host.selinux.modules.mongodb ?? []).filter((p) => p !== 200);
  fixfiles(c);
  c.out('test -d /var/lib/mongo && /sbin/restorecon -R /var/lib/mongo || true\n');
  c.out('test -d /run/mongo && /sbin/restorecon -R /run/mongodb || true\n');
  c.s.playground.clock += 15;
  return 0;
}
