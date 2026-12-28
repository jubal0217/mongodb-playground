import tuned from '../../../content/upstream/tuned.json';
import { rfc2822 } from './time';

/**
 * Facts about the lab's server image: Red Hat's RHEL 9.8 KVM Guest Image.
 * Sources: the UBI 9.8 image for /etc/os-release (redhat-release-9.8-1.0.el9), the RHEL 9 qcow2
 * image definition in osbuild/images (data/distrodefs/rhel-9/imagetypes.yaml) for what is and
 * isn't installed, and cloud-init's RHEL defaults for the login user.
 */

export const LOGIN_USER = 'cloud-user';

export const OS_RELEASE = `NAME="Red Hat Enterprise Linux"
VERSION="9.8 (Plow)"
ID="rhel"
ID_LIKE="fedora"
VERSION_ID="9.8"
PLATFORM_ID="platform:el9"
PRETTY_NAME="Red Hat Enterprise Linux 9.8 (Plow)"
ANSI_COLOR="0;31"
LOGO="fedora-logo-icon"
CPE_NAME="cpe:/o:redhat:enterprise_linux:9::baseos"
HOME_URL="https://www.redhat.com/"
DOCUMENTATION_URL="https://access.redhat.com/documentation/en-us/red_hat_enterprise_linux/9"
BUG_REPORT_URL="https://issues.redhat.com/"

REDHAT_BUGZILLA_PRODUCT="Red Hat Enterprise Linux 9"
REDHAT_BUGZILLA_PRODUCT_VERSION=9.8
REDHAT_SUPPORT_PRODUCT="Red Hat Enterprise Linux"
REDHAT_SUPPORT_PRODUCT_VERSION="9.8"
`;

/** setup's /etc/hosts. */
export const DEFAULT_HOSTS = `127.0.0.1   localhost localhost.localdomain localhost4 localhost4.localdomain4
::1         localhost localhost.localdomain localhost6 localhost6.localdomain6
`;

/**
 * /etc/passwd: the UBI 9.8 file, then the users the cloud image's extra packages add, then
 * cloud-init's login user. The dynamic IDs (polkitd to chrony) depend on install order, so they
 * are illustrative.
 */
export const PASSWD = `root:x:0:0:root:/root:/bin/bash
bin:x:1:1:bin:/bin:/sbin/nologin
daemon:x:2:2:daemon:/sbin:/sbin/nologin
adm:x:3:4:adm:/var/adm:/sbin/nologin
lp:x:4:7:lp:/var/spool/lpd:/sbin/nologin
sync:x:5:0:sync:/sbin:/bin/sync
shutdown:x:6:0:shutdown:/sbin:/sbin/shutdown
halt:x:7:0:halt:/sbin:/sbin/halt
mail:x:8:12:mail:/var/spool/mail:/sbin/nologin
operator:x:11:0:operator:/root:/sbin/nologin
games:x:12:100:games:/usr/games:/sbin/nologin
ftp:x:14:50:FTP User:/var/ftp:/sbin/nologin
nobody:x:65534:65534:Kernel Overflow User:/:/sbin/nologin
tss:x:59:59:Account used for TPM access:/:/usr/sbin/nologin
systemd-coredump:x:999:999:systemd Core Dumper:/:/sbin/nologin
dbus:x:81:81:System Message Bus:/:/usr/sbin/nologin
polkitd:x:998:998:User for polkitd:/:/sbin/nologin
setroubleshoot:x:997:997:SELinux troubleshoot server:/var/lib/setroubleshoot:/usr/sbin/nologin
rpc:x:32:32:Rpcbind Daemon:/var/lib/rpcbind:/sbin/nologin
sssd:x:996:996:User for sssd:/:/sbin/nologin
rpcuser:x:29:29:RPC Service User:/var/lib/nfs:/sbin/nologin
sshd:x:74:74:Privilege-separated SSH:/usr/share/empty.sshd:/usr/sbin/nologin
chrony:x:995:995:chrony system user:/var/lib/chrony:/sbin/nologin
cloud-user:x:1000:1000:Cloud User:/home/cloud-user:/bin/bash
`;

/** /etc/group, built the same way. cloud-init adds cloud-user to adm and systemd-journal. */
export const GROUP = `root:x:0:
bin:x:1:
daemon:x:2:
sys:x:3:
adm:x:4:cloud-user
tty:x:5:
disk:x:6:
lp:x:7:
mem:x:8:
kmem:x:9:
wheel:x:10:
cdrom:x:11:
mail:x:12:
man:x:15:
dialout:x:18:
floppy:x:19:
games:x:20:
tape:x:33:
video:x:39:
ftp:x:50:
lock:x:54:
audio:x:63:
users:x:100:
nobody:x:65534:
tss:x:59:
utmp:x:22:
utempter:x:35:
input:x:104:
kvm:x:36:
render:x:105:
sgx:x:106:
systemd-journal:x:190:cloud-user
systemd-coredump:x:999:
dbus:x:81:
polkitd:x:998:
ssh_keys:x:101:
setroubleshoot:x:997:
rpc:x:32:
sssd:x:996:
rpcuser:x:29:
sshd:x:74:
chrony:x:995:
cloud-user:x:1000:
`;

/**
 * cloud-init's write_sudo_rules: a header with the time cloud-init ran, a blank line, then the rule
 * from RHEL's cloud.cfg.
 */
export const cloudInitSudoers = (
  ranAt: number,
): string => `# Created by cloud-init v. ${CLOUD_INIT_VERSION} on ${rfc2822(ranAt)}

# User rules for ${LOGIN_USER}
${LOGIN_USER} ALL=(ALL) NOPASSWD:ALL
`;
/** cloud-init's version plus the RPM release, as RHEL's spec file sets it. The release is illustrative. */
export const CLOUD_INIT_VERSION = '24.4-8.el9';

/**
 * /etc/skel from bash-5.1.8 (GPL-3.0-or-later), which useradd copies into the login user's home.
 * Their time in the package: 15 February 2024.
 */
export const SKEL: Record<string, string> = {
  '.bash_logout': '# ~/.bash_logout\n\n',
  '.bash_profile':
    '# .bash_profile\n\n# Get the aliases and functions\nif [ -f ~/.bashrc ]; then\n\t. ~/.bashrc\nfi\n\n# User specific environment and startup programs\n',
  '.bashrc':
    '# .bashrc\n\n# Source global definitions\nif [ -f /etc/bashrc ]; then\n\t. /etc/bashrc\nfi\n\n# User specific environment\nif ! [[ "$PATH" =~ "$HOME/.local/bin:$HOME/bin:" ]]\nthen\n    PATH="$HOME/.local/bin:$HOME/bin:$PATH"\nfi\nexport PATH\n\n# Uncomment the following line if you don\'t like systemctl\'s auto-paging feature:\n# export SYSTEMD_PAGER=\n\n# User specific aliases and functions\nif [ -d ~/.bashrc.d ]; then\n\tfor rc in ~/.bashrc.d/*; do\n\t\tif [ -f "$rc" ]; then\n\t\t\t. "$rc"\n\t\tfi\n\tdone\nfi\n\nunset rc\n',
};
export const SKEL_TIME = Date.UTC(2024, 1, 15, 16, 13, 49) / 1000;

/**
 * The public key the learner's VM was created with, which cloud-init puts in authorized_keys.
 * Made up.
 */
export const LOGIN_KEY =
  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGx0b2NrLWxhYi1rZXktbm90LWEtcmVhbC1rZXktMDAwMQ you@laptop\n';

/** Files every server starts with. All belong to root; FILE_MODES has the ones that aren't 644. */
export const baseFiles = (boot: number): Record<string, string> => ({
  '/etc/os-release': OS_RELEASE,
  '/etc/redhat-release': 'Red Hat Enterprise Linux release 9.8 (Plow)\n',
  '/etc/hosts': DEFAULT_HOSTS,
  '/etc/passwd': PASSWD,
  '/etc/group': GROUP,
  '/etc/sudoers.d/90-cloud-init-users': cloudInitSudoers(boot + 12),
  '/etc/selinux/config': SELINUX_CONFIG,
  '/etc/sysctl.conf': SYSCTL_CONF,
  '/etc/fstab': FSTAB,
  '/etc/tuned/active_profile': 'virtual-guest\n',
  '/etc/tuned/profile_mode': 'auto\n',
  ...Object.fromEntries(Object.entries(tuned.files).map(([path, { text }]) => [path, text])),
  ...KERNEL_SETTINGS,
});

/** /etc/selinux/config from selinux-policy 38.1.75-2.el9_8, the version on the RHEL 9.8 image. */
export const SELINUX_CONFIG =
  '\n# This file controls the state of SELinux on the system.\n# SELINUX= can take one of these three values:\n#     enforcing - SELinux security policy is enforced.\n#     permissive - SELinux prints warnings instead of enforcing.\n#     disabled - No SELinux policy is loaded.\n# See also:\n# https://access.redhat.com/documentation/en-us/red_hat_enterprise_linux/9/html/using_selinux/changing-selinux-states-and-modes_using-selinux#changing-selinux-modes-at-boot-time_changing-selinux-states-and-modes\n#\n# NOTE: Up to RHEL 8 release included, SELINUX=disabled would also\n# fully disable SELinux during boot. If you need a system with SELinux\n# fully disabled instead of SELinux running with no policy loaded, you\n# need to pass selinux=0 to the kernel command line. You can use grubby\n# to persistently set the bootloader to boot with selinux=0:\n#\n#    grubby --update-kernel ALL --args selinux=0\n#\n# To revert back to SELinux enabled:\n#\n#    grubby --update-kernel ALL --remove-args selinux\n#\nSELINUX=enforcing\n# SELINUXTYPE= can take one of these three values:\n#     targeted - Targeted processes are protected,\n#     mls - Multi Level Security protection.\nSELINUXTYPE=targeted\n\n\n';

/**
 * Kernel settings the lab reads and the docs change. RHEL 9's kernel enables transparent huge
 * pages for everything (CONFIG_TRANSPARENT_HUGEPAGE_ALWAYS), and the tuned profile a KVM guest
 * gets (virtual-guest, from throughput-performance) keeps it at always.
 */
export const KERNEL_SETTINGS: Record<string, string> = {
  // A virtio disk with a queue for each CPU gets no scheduler. The read-ahead is TuneD's.
  '/sys/block/vda/queue/scheduler': '[none] mq-deadline kyber bfq\n',
  '/sys/block/vda/queue/read_ahead_kb': '4096\n',
  '/sys/kernel/mm/transparent_hugepage/enabled': '[always] madvise never\n',
  '/sys/kernel/mm/transparent_hugepage/defrag': 'always defer defer+madvise [madvise] never\n',
  '/sys/kernel/mm/transparent_hugepage/khugepaged/max_ptes_none': '511\n',
  '/proc/sys/vm/overcommit_memory': '0\n',
  // virtual-guest sets these two. The rest are the kernel's defaults for a 4 GiB VM, except
  // file-max, which systemd raises at boot, and pid_max (below).
  '/proc/sys/vm/swappiness': '30\n',
  '/proc/sys/vm/dirty_ratio': '30\n',
  '/proc/sys/vm/dirty_background_ratio': '10\n',
  '/proc/sys/vm/max_map_count': '65530\n',
  '/proc/sys/vm/zone_reclaim_mode': '0\n',
  '/proc/sys/fs/file-max': '9223372036854775807\n',
  '/proc/sys/fs/nr_open': '1048576\n',
  // RHEL's 50-pid-max.conf raises pid_max.
  '/proc/sys/kernel/pid_max': '4194304\n',
  '/proc/sys/kernel/threads-max': '29674\n',
  '/proc/sys/kernel/numa_balancing': '0\n',
  '/proc/sys/net/core/somaxconn': '4096\n',
  '/proc/sys/net/ipv4/ip_forward': '0\n',
  '/proc/sys/net/ipv4/ip_local_port_range': '32768\t60999\n',
  '/proc/sys/net/ipv4/tcp_fin_timeout': '60\n',
  '/proc/sys/net/ipv4/tcp_keepalive_time': '7200\n',
  '/proc/sys/net/ipv4/tcp_keepalive_intvl': '75\n',
  '/proc/sys/net/ipv4/tcp_keepalive_probes': '9\n',
};

/** The kernel's own values of what TuneD's virtual-guest profile changes, as they are at boot. */
export const BEFORE_TUNED: Record<string, string> = {
  '/sys/block/vda/queue/read_ahead_kb': '128\n',
  '/proc/sys/vm/swappiness': '60\n',
  '/proc/sys/vm/dirty_ratio': '20\n',
  '/proc/sys/vm/dirty_background_ratio': '10\n',
};

/** What the image definition (osbuild/images, RHEL 9 qcow2) writes. The UUIDs are illustrative. */
const FSTAB =
  'UUID=2c5d8f8a-4d8e-4b5f-8e4c-9b1f8d3a6e21\t/\txfs\tdefaults\t0\t0\n' +
  'UUID=d8c0dc68-e3cc-4c7c-b5c1-5cf7cba0d1ff\t/boot\txfs\tdefaults\t0\t0\n' +
  'UUID=7B77-95E7\t/boot/efi\tvfat\tdefaults,uid=0,gid=0,umask=077,shortname=winnt\t0\t2\n';

/** /etc/sysctl.conf from systemd-udev 252: comments only. */
export const SYSCTL_CONF =
  '# sysctl settings are defined through files in\n# /usr/lib/sysctl.d/, /run/sysctl.d/, and /etc/sysctl.d/.\n#\n# Vendors settings live in /usr/lib/sysctl.d/.\n# To override a whole file, create a new file with the same in\n# /etc/sysctl.d/ and put new settings there. To override\n# only specific settings, add a file with a lexically later\n# name in /etc/sysctl.d/ and put new settings there.\n#\n# For more information, see sysctl.conf(5) and sysctl.d(5).\n';
/** The usrmerge links at the top of the tree, and sysctl.d's link to /etc/sysctl.conf. */
export const BASE_LINKS: Record<string, string> = {
  '/etc/sysctl.d/99-sysctl.conf': '../sysctl.conf',
  '/bin': 'usr/bin',
  '/lib': 'usr/lib',
  '/lib64': 'usr/lib64',
  '/sbin': 'usr/sbin',
};

export const FILE_MODES: Record<string, number> = {
  '/etc/sudoers.d/90-cloud-init-users': 0o440,
};

/**
 * RHEL 9's /etc/pam.d/postlogin runs pam_umask with USERGROUPS_ENAB yes and UMASK 022 from
 * /etc/login.defs: a user whose primary group has their own name gets 002, root gets 022.
 */
export const umaskFor = (user: string): number => (user === 'root' ? 0o022 : 0o002);

/**
 * When the image's own files were last changed, for `ls -l`: redhat-release in the UBI 9.8 image
 * is from 7 April 2026. Files from packages the learner installs get the package's build time.
 */
export const IMAGE_BUILT = Date.UTC(2026, 3, 7, 14, 2) / 1000;

/** RHEL 9.8's kernel at release (RHBA-2026:18586), as uname -r and mongod print it. */
export const KERNEL = '5.14.0-687.5.1.el9_8.x86_64';

/** `id` on SELinux in enforcing mode, for a user who logged in over SSH. */
export const SELINUX_CONTEXT = 'unconfined_u:unconfined_r:unconfined_t:s0-s0:c0.c1023';

export const BASE_DIRS: [string, number][] = [
  ['/', 0o555],
  ['/afs', 0o555],
  ['/boot', 0o555],
  ['/dev', 0o755],
  ['/media', 0o755],
  ['/mnt', 0o755],
  ['/opt', 0o755],
  ['/srv', 0o755],
  ['/usr/sbin', 0o555],
  ['/usr/lib64', 0o555],
  ['/etc', 0o755],
  ['/etc/sudoers.d', 0o750],
  ['/etc/yum.repos.d', 0o755],
  ['/etc/selinux', 0o755],
  ['/usr/share', 0o755],
  ['/usr/share/selinux', 0o755],
  ['/usr/share/selinux/targeted', 0o755],
  ['/etc/systemd', 0o755],
  ['/etc/systemd/system', 0o755],
  ['/home', 0o755],
  ['/root', 0o550],
  ['/var/tmp', 0o1777],
  ['/run', 0o755],
  ['/tmp', 0o1777],
  ['/usr', 0o755],
  ['/usr/bin', 0o555],
  ['/usr/lib', 0o555],
  ['/usr/lib/systemd', 0o755],
  ['/usr/lib/systemd/system', 0o755],
  ['/var', 0o755],
  ['/var/lib', 0o755],
  ['/var/log', 0o755],
  ['/proc', 0o555],
  ['/proc/sys', 0o555],
  ['/proc/sys/vm', 0o555],
  ['/proc/sys/fs', 0o555],
  ['/proc/sys/kernel', 0o555],
  ['/proc/sys/net', 0o555],
  ['/proc/sys/net/core', 0o555],
  ['/proc/sys/net/ipv4', 0o555],
  ['/etc/sysctl.d', 0o755],
  ['/sys', 0o555],
  ['/sys/kernel', 0o755],
  ['/sys/kernel/mm', 0o755],
  ['/sys/kernel/mm/transparent_hugepage', 0o755],
  ['/sys/kernel/mm/transparent_hugepage/khugepaged', 0o755],
  ['/sys/block', 0o755],
  ['/sys/block/vda', 0o755],
  ['/sys/block/vda/queue', 0o755],
  ['/etc/tuned', 0o755],
  ['/usr/lib/tuned', 0o755],
  ['/usr/lib/tuned/throughput-performance', 0o755],
  ['/usr/lib/tuned/virtual-guest', 0o755],
];

/**
 * Not on the image. The real shell says "command not found"; the lab adds a note that it isn't
 * installed, with the tip here when there is one. Checked against the qcow2 package set and the
 * @core group: net-tools, bind-utils, vim-enhanced, nano, wget and lsof are in neither.
 */
export const NOT_INSTALLED: Record<string, string> = {
  netstat: 'RHEL 9 uses ss instead: ss -tlnp',
  ifconfig: 'RHEL 9 uses ip instead: ip a',
  route: 'Use ip route.',
  arp: 'Use ip neigh.',
  nslookup: 'Use getent hosts NAME.',
  dig: 'Use getent hosts NAME.',
  host: 'Use getent hosts NAME.',
  telnet: 'To test a port, connect with mongosh --host NAME --port 27017.',
  nc: 'To test a port, connect with mongosh --host NAME --port 27017.',
  ncat: 'To test a port, connect with mongosh --host NAME --port 27017.',
  wget: 'curl is installed.',
  vim: 'vi is installed. The lab edits files with sed or tee instead of a full-screen editor.',
  nano: 'The lab edits files with sed or tee instead of a full-screen editor.',
  emacs: 'The lab edits files with sed or tee instead of a full-screen editor.',
  htop: 'Use top.',
  lsof: 'Use ss -tlnp to see which process listens on a port.',
  tmux: '',
  screen: '',
  tree: '',
  traceroute: '',
  numactl: '',
  iostat: '',
  sar: '',
  mongo: 'The legacy mongo shell was removed in MongoDB 6.0. Use mongosh.',
  mongosh: "It comes with MongoDB's packages: mongodb-org pulls in mongodb-mongosh.",
};

/**
 * The Red Hat repositories a registered RHEL 9 server has (from /etc/yum.repos.d/redhat.repo,
 * which subscription-manager writes and the lab doesn't show as a file).
 */
export const RHEL_REPOS = [
  {
    id: 'rhel-9-for-x86_64-appstream-rpms',
    name: 'Red Hat Enterprise Linux 9 for x86_64 - AppStream (RPMs)',
  },
  {
    id: 'rhel-9-for-x86_64-baseos-rpms',
    name: 'Red Hat Enterprise Linux 9 for x86_64 - BaseOS (RPMs)',
  },
];
