import type { Playground, Server } from '../playground';
import { RHEL_FILES, findRhel, rhelEvr } from '../packages/rhel';
import { startUnit } from '../systemd/jobs';
import { daemonReload, loadUnit, newJob, wantsLink } from '../systemd/manager';
import { PACKAGE_FILES } from './daemon';

/**
 * The firewalld package on a server: its files (the ones the lab reads, from the 1.3.4-20.el9_8
 * RPM), the unit links its %post makes through RHEL's preset, and a server that came with it.
 */

const UNIT = '/usr/lib/systemd/system/firewalld.service';
const ALIAS = '/etc/systemd/system/dbus-org.fedoraproject.FirewallD1.service';
const WANTS = wantsLink('multi-user.target', 'firewalld.service');

const DIRS: [string, number][] = [
  ['/usr/sbin', 0o555],
  ['/etc/sysconfig', 0o755],
  ['/etc/firewalld', 0o750],
  ['/etc/firewalld/helpers', 0o750],
  ['/etc/firewalld/icmptypes', 0o750],
  ['/etc/firewalld/ipsets', 0o750],
  ['/etc/firewalld/policies', 0o750],
  ['/etc/firewalld/services', 0o750],
  ['/etc/firewalld/zones', 0o750],
  ['/usr/lib/firewalld', 0o755],
  ['/usr/lib/firewalld/helpers', 0o755],
  ['/usr/lib/firewalld/icmptypes', 0o755],
  ['/usr/lib/firewalld/ipsets', 0o755],
  ['/usr/lib/firewalld/policies', 0o755],
  ['/usr/lib/firewalld/services', 0o755],
  ['/usr/lib/firewalld/zones', 0o755],
];

/** The package's files. Config files already there stay, as %config(noreplace) keeps them. */
export function installFirewalld(sv: Server): void {
  for (const [path, mode] of DIRS) sv.fs.dirs[path] ??= { owner: 'root', group: 'root', mode };
  for (const [path, content] of Object.entries(PACKAGE_FILES)) {
    if (path.startsWith('/etc/') && sv.fs.files[path]) continue;
    sv.fs.files[path] = { content, owner: 'root', group: 'root', mode: 0o644 };
  }
  daemonReload(sv);
}

const link = (sv: Server, path: string) => {
  const dir = path.slice(0, path.lastIndexOf('/'));
  sv.fs.dirs[dir] ??= { owner: 'root', group: 'root', mode: 0o755 };
  sv.fs.files[path] = { content: '', owner: 'root', group: 'root', mode: 0o777, link: UNIT };
};

/**
 * firewalld's %post: `systemd-update-helper install-system-units` runs `systemctl preset`, and
 * RHEL's 90-default.preset says enable. Returns what systemctl printed, alias first.
 */
export function presetFirewalld(sv: Server): string {
  installFirewalld(sv);
  let out = '';
  for (const path of [ALIAS, WANTS]) {
    if (sv.fs.files[path]?.link !== undefined) continue;
    link(sv, path);
    out += `Created symlink ${path} → ${UNIT}.\n`;
  }
  return out;
}

const PACKAGES = [
  'firewalld',
  'firewalld-filesystem',
  'ipset',
  'ipset-libs',
  'iptables-nft',
  'libcap-ng-python3',
  'libnftnl',
  'nftables',
  'python3-firewall',
  'python3-nftables',
];

/**
 * A server that came with firewalld (the replica set module's): installed before the lab's
 * first boot, enabled, and started during boot at `bootMs`.
 */
export function bootWithFirewalld(pg: Playground, sv: Server, bootMs: number): void {
  for (const name of PACKAGES) {
    const p = findRhel(name)!;
    sv.rpm[name] = {
      evr: rhelEvr(p),
      arch: p.arch,
      repo: p.repo,
      reason: name === 'firewalld' ? 'user' : 'dependency',
      installedAt: -86400,
    };
    for (const [path, mode, size] of RHEL_FILES[name] ?? []) {
      sv.fs.files[path] = { content: '', owner: 'root', group: 'root', mode, size };
    }
  }
  presetFirewalld(sv);
  const u = loadUnit(sv, 'firewalld.service');
  if (u) startUnit(pg, sv, u, bootMs, newJob(sv), { sh: () => 0 });
}
