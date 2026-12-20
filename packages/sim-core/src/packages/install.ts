import { parentOf } from '../fs';
import type { Server } from '../playground';
import { daemonReload } from '../systemd/manager';
import { addSystemAccount } from '../users';
import type { Package } from './catalog';
import { FILE_TEXT, evr } from './catalog';

const UNIT_DIR = '/usr/lib/systemd/system';
const WANTS = '/etc/systemd/system/multi-user.target.wants';

/**
 * What rpm does when it installs `pkg`: its %pre scriptlet, its files, its %post scriptlet.
 * The scriptlets aren't run as shell: the lab does what MongoDB's scripts do (create the mongod
 * account, enable the service), and the reference tests check the scripts still say that.
 * Returns what the scriptlets print.
 */
export function installPackage(
  server: Server,
  pkg: Package,
  reason: 'user' | 'dependency',
  at: number,
): string {
  const pre = pkg.scripts?.pre ?? '';
  if (/useradd -M -r -g mongod -d \/var\/lib\/mongo -s \/bin\/false/.test(pre)) {
    addSystemAccount(server, 'mongod', {
      home: '/var/lib/mongo',
      shell: '/bin/false',
      comment: 'mongod',
    });
  }
  const fs = server.fs;
  const mkdirs = (path: string) => {
    if (path === '/' || fs.dirs[path]) return;
    mkdirs(parentOf(path));
    fs.dirs[path] = { owner: 'root', group: 'root', mode: 0o755 };
  };
  for (const f of pkg.files) {
    mkdirs(parentOf(f.path));
    const mode = parseInt(f.mode, 8);
    // rpm gives each file its time in the package, which is about the package's build time.
    if (f.type === 'dir')
      fs.dirs[f.path] = { owner: f.user, group: f.group, mode, mtime: pkg.buildTime };
    else {
      const node = {
        content: FILE_TEXT[f.path]?.text ?? '',
        owner: f.user,
        group: f.group,
        mode,
        size: f.size,
        mtime: pkg.buildTime,
      };
      // A config file the learner already has stays; rpm would put the package's as .rpmnew.
      if (f.flags?.includes('noreplace') && fs.files[f.path]) continue;
      fs.files[f.path] = f.type === 'link' ? { ...node, link: f.link! } : node;
    }
  }
  server.rpm[pkg.name] = {
    evr: evr(pkg),
    arch: pkg.arch,
    repo: 'mongodb-org-9.0',
    reason,
    installedAt: at,
  };
  // systemd's rpm trigger reloads units after a package adds or removes unit files.
  daemonReload(server);

  const post = pkg.scripts?.post ?? '';
  const enable = /systemctl enable (\S+)/.exec(post);
  if (enable) {
    const unit = `${enable[1]}.service`;
    mkdirs(WANTS);
    fs.files[`${WANTS}/${unit}`] = {
      content: '',
      owner: 'root',
      group: 'root',
      mode: 0o777,
      link: `${UNIT_DIR}/${unit}`,
    };
    // systemd 252 under a UTF-8 locale.
    return `Created symlink ${WANTS}/${unit} → ${UNIT_DIR}/${unit}.`;
  }
  return '';
}

/**
 * What rpm does when it erases `pkg`: %preun (systemctl disable), then its files, last first. A
 * config file that was changed is kept as .rpmsave, and a directory that still holds other files
 * stays. Returns what %preun printed and rpm's warnings.
 */
export function removePackage(server: Server, pkg: Package): { preun: string; warnings: string } {
  const fs = server.fs;
  let preun = '';
  const disable = /systemctl disable (\S+)/.exec(pkg.scripts?.preun ?? '');
  const link = disable ? `${WANTS}/${disable[1]}.service` : '';
  if (link && fs.files[link]) {
    delete fs.files[link];
    // systemd 252's wording, quotes included.
    preun = `Removed "${link}".`;
  }
  const warnings: string[] = [];
  for (const f of [...pkg.files].reverse()) {
    if (f.type === 'dir') {
      const inside = (p: string) => p.startsWith(f.path + '/');
      if (!Object.keys(fs.files).some(inside) && !Object.keys(fs.dirs).some(inside))
        delete fs.dirs[f.path];
      continue;
    }
    const node = fs.files[f.path];
    if (!node) continue;
    const shipped = FILE_TEXT[f.path]?.text ?? '';
    if (f.flags?.includes('config') && node.content !== shipped) {
      fs.files[`${f.path}.rpmsave`] = node;
      warnings.push(`warning: ${f.path} saved as ${f.path}.rpmsave`);
    }
    delete fs.files[f.path];
  }
  delete server.rpm[pkg.name];
  daemonReload(server);
  return { preun, warnings: warnings.join('\n') };
}
