/**
 * RHEL 9 packages the SELinux policy build needs, from the BaseOS and AppStream repositories as
 * they were on 2026-12-09 (RHEL 9.9-era builds, which a registered 9.8 server installs).
 * Versions and dependencies are RHEL's; sizes are AlmaLinux's builds of the same versions, as
 * RHEL's repositories need a subscription to read. `requires` lists only the packages here.
 */
export interface RhelPackage {
  name: string;
  arch: string;
  epoch: number;
  version: string;
  release: string;
  repo: string;
  downloadSize: number;
  installedSize: number;
  summary: string;
  requires: string[];
}

export const RHEL_PACKAGES: RhelPackage[] = [
  {
    name: 'checkpolicy',
    arch: 'x86_64',
    epoch: 0,
    version: '3.6',
    release: '1.el9',
    repo: 'rhel-9-for-x86_64-appstream-rpms',
    downloadSize: 359145,
    installedSize: 1546678,
    summary: 'SELinux policy compiler',
    requires: [],
  },
  {
    name: 'git',
    arch: 'x86_64',
    epoch: 0,
    version: '2.52.1',
    release: '1.el9_9',
    repo: 'rhel-9-for-x86_64-appstream-rpms',
    downloadSize: 39641,
    installedSize: 57738,
    summary: 'Fast Version Control System',
    requires: ['git-core', 'git-core-doc', 'perl-Git', 'perl-TermReadKey', 'perl-lib'],
  },
  {
    name: 'git-core',
    arch: 'x86_64',
    epoch: 0,
    version: '2.52.1',
    release: '1.el9_9',
    repo: 'rhel-9-for-x86_64-appstream-rpms',
    downloadSize: 5233791,
    installedSize: 24621571,
    summary: 'Core package of git with minimal functionality',
    requires: [],
  },
  {
    name: 'git-core-doc',
    arch: 'noarch',
    epoch: 0,
    version: '2.52.1',
    release: '1.el9_9',
    repo: 'rhel-9-for-x86_64-appstream-rpms',
    downloadSize: 2988933,
    installedSize: 19422090,
    summary: 'Documentation files for git-core',
    requires: ['git-core'],
  },
  {
    name: 'm4',
    arch: 'x86_64',
    epoch: 0,
    version: '1.4.19',
    release: '1.el9',
    repo: 'rhel-9-for-x86_64-appstream-rpms',
    downloadSize: 300910,
    installedSize: 595478,
    summary: 'GNU macro processor',
    requires: [],
  },
  {
    name: 'make',
    arch: 'x86_64',
    epoch: 1,
    version: '4.3',
    release: '8.el9',
    repo: 'rhel-9-for-x86_64-baseos-rpms',
    downloadSize: 542838,
    installedSize: 1719678,
    summary: 'A GNU tool which simplifies the build process for users',
    requires: [],
  },
  {
    name: 'perl-DynaLoader',
    arch: 'x86_64',
    epoch: 0,
    version: '1.47',
    release: '484.el9_8',
    repo: 'rhel-9-for-x86_64-appstream-rpms',
    downloadSize: 24934,
    installedSize: 33065,
    summary: 'Dynamically load C libraries into Perl code',
    requires: [],
  },
  {
    name: 'perl-Error',
    arch: 'noarch',
    epoch: 1,
    version: '0.17029',
    release: '7.el9',
    repo: 'rhel-9-for-x86_64-appstream-rpms',
    downloadSize: 41922,
    installedSize: 79692,
    summary: 'Error/exception handling in an OO-ish way',
    requires: [],
  },
  {
    name: 'perl-Git',
    arch: 'noarch',
    epoch: 0,
    version: '2.52.1',
    release: '1.el9_9',
    repo: 'rhel-9-for-x86_64-appstream-rpms',
    downloadSize: 37778,
    installedSize: 66985,
    summary: 'Perl interface to Git',
    requires: ['git', 'perl-Error'],
  },
  {
    name: 'perl-TermReadKey',
    arch: 'x86_64',
    epoch: 0,
    version: '2.38',
    release: '11.el9',
    repo: 'rhel-9-for-x86_64-appstream-rpms',
    downloadSize: 36531,
    installedSize: 66314,
    summary: 'A perl module for simple terminal control',
    requires: ['perl-DynaLoader'],
  },
  {
    name: 'perl-lib',
    arch: 'x86_64',
    epoch: 0,
    version: '0.65',
    release: '484.el9_8',
    repo: 'rhel-9-for-x86_64-appstream-rpms',
    downloadSize: 13831,
    installedSize: 9672,
    summary: 'Manipulate @INC at compile time',
    requires: [],
  },
  {
    name: 'policycoreutils',
    arch: 'x86_64',
    epoch: 0,
    version: '3.6',
    release: '9.el9',
    repo: 'rhel-9-for-x86_64-baseos-rpms',
    downloadSize: 210327,
    installedSize: 722176,
    summary: 'SELinux policy core utilities',
    requires: [],
  },
  {
    name: 'policycoreutils-devel',
    arch: 'x86_64',
    epoch: 0,
    version: '3.6',
    release: '9.el9',
    repo: 'rhel-9-for-x86_64-appstream-rpms',
    downloadSize: 145497,
    installedSize: 333953,
    summary: 'SELinux policy core policy devel utilities',
    requires: ['make', 'policycoreutils-python-utils', 'selinux-policy-devel'],
  },
  {
    name: 'policycoreutils-python-utils',
    arch: 'noarch',
    epoch: 0,
    version: '3.6',
    release: '9.el9',
    repo: 'rhel-9-for-x86_64-appstream-rpms',
    downloadSize: 71664,
    installedSize: 120395,
    summary: 'SELinux policy core python utilities',
    requires: ['python3-policycoreutils'],
  },
  {
    name: 'python3-policycoreutils',
    arch: 'noarch',
    epoch: 0,
    version: '3.6',
    release: '9.el9',
    repo: 'rhel-9-for-x86_64-appstream-rpms',
    downloadSize: 2147231,
    installedSize: 5613583,
    summary: 'SELinux policy core python3 interfaces',
    requires: ['policycoreutils'],
  },
  {
    name: 'selinux-policy',
    arch: 'noarch',
    epoch: 0,
    version: '38.1.86',
    release: '1.el9',
    repo: 'rhel-9-for-x86_64-baseos-rpms',
    downloadSize: 42098,
    installedSize: 25929,
    summary: 'SELinux policy configuration',
    requires: ['policycoreutils', 'selinux-policy-targeted'],
  },
  {
    name: 'selinux-policy-devel',
    arch: 'noarch',
    epoch: 0,
    version: '38.1.86',
    release: '1.el9',
    repo: 'rhel-9-for-x86_64-appstream-rpms',
    downloadSize: 1211976,
    installedSize: 23732040,
    summary: 'SELinux policy development files',
    requires: ['m4', 'make', 'policycoreutils-devel', 'selinux-policy'],
  },
  {
    name: 'selinux-policy-targeted',
    arch: 'noarch',
    epoch: 0,
    version: '38.1.86',
    release: '1.el9',
    repo: 'rhel-9-for-x86_64-baseos-rpms',
    downloadSize: 6870818,
    installedSize: 19111584,
    summary: 'SELinux targeted policy',
    requires: ['policycoreutils', 'selinux-policy'],
  },
];

/**
 * Requires that name one exact version (`Requires: selinux-policy = 38.1.86-1.el9`): installing
 * or upgrading the first means upgrading the second too, and the other way round.
 */
export const EXACT: [string, string][] = [
  ['selinux-policy-devel', 'selinux-policy'],
  ['selinux-policy-targeted', 'selinux-policy'],
  ['selinux-policy', 'selinux-policy-targeted'],
  ['policycoreutils-devel', 'policycoreutils-python-utils'],
  ['policycoreutils-python-utils', 'python3-policycoreutils'],
  ['python3-policycoreutils', 'policycoreutils'],
  ['perl-Git', 'git'],
];

/** These packages as the RHEL 9.8 KVM guest image has them installed, at 9.8's release. */
export const ON_IMAGE_RPMS: Record<string, { evr: string; arch: string }> = {
  checkpolicy: { evr: '3.6-1.el9', arch: 'x86_64' },
  policycoreutils: { evr: '3.6-5.el9', arch: 'x86_64' },
  'policycoreutils-python-utils': { evr: '3.6-5.el9', arch: 'noarch' },
  'python3-policycoreutils': { evr: '3.6-5.el9', arch: 'noarch' },
  'selinux-policy': { evr: '38.1.75-2.el9_8', arch: 'noarch' },
  'selinux-policy-targeted': { evr: '38.1.75-2.el9_8', arch: 'noarch' },
};

/** Files the lab looks for, by the package that installs them, with their real sizes. */
export const RHEL_FILES: Record<string, [path: string, mode: number, size: number][]> = {
  'git-core': [['/usr/bin/git', 0o755, 4397496]],
  make: [['/usr/bin/make', 0o755, 255792]],
  'selinux-policy-devel': [['/usr/share/selinux/devel/Makefile', 0o644, 368]],
};

export const findRhel = (name: string): RhelPackage | undefined =>
  RHEL_PACKAGES.find((p) => p.name === name);

/** epoch:version-release, with the epoch only when it isn't 0, as dnf shows it. */
export const rhelEvr = (p: RhelPackage): string =>
  `${p.epoch ? `${p.epoch}:` : ''}${p.version}-${p.release}`;
