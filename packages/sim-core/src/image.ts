/**
 * Facts about the lab's server image: Red Hat's RHEL 9.8 KVM Guest Image (D14, D15).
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

export const BASE_FILES: Record<string, string> = {
  '/etc/os-release': OS_RELEASE,
  '/etc/redhat-release': 'Red Hat Enterprise Linux release 9.8 (Plow)\n',
  '/etc/hosts': DEFAULT_HOSTS,
};

/** Directories every server starts with, and their modes. */
export const BASE_DIRS: [string, number][] = [
  ['/', 0o555],
  ['/etc', 0o755],
  ['/etc/yum.repos.d', 0o755],
  ['/etc/systemd', 0o755],
  ['/etc/systemd/system', 0o755],
  ['/home', 0o755],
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
];

/**
 * Not on the image. The real shell says "command not found", and a lab note names the RHEL 9 way.
 * Checked against the qcow2 package set and the @core group: net-tools, bind-utils, vim-enhanced,
 * nano, wget and lsof are in neither.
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
};

/**
 * Commands that ship with the image. The ones the sim doesn't act out yet answer with one dim
 * line instead of a false "command not found". Each later piece of the engine moves its commands
 * from here into the command registry.
 */
export const ON_IMAGE = new Set(
  (
    'alias awk chmod chown chronyc cp crontab curl cut date df dmesg dnf du env file find free ' +
    'getenforce getent getsebool grep head hostname hostnamectl id ip journalctl kill killall ' +
    'less ln ls lsblk lscpu lsmod man mkdir modprobe more mount mv nice nmcli nproc openssl passwd ' +
    'pgrep pidof ping pkill ps python3 renice restorecon rm rpm rsync scp sed semanage sestatus ' +
    'setsebool source ss ssh stat subscription-manager sysctl systemctl tail tar tcpdump ' +
    'timedatectl top touch tr tuned-adm type ulimit umount uname uptime useradd usermod vi visudo ' +
    'w watch wc which who xargs yum'
  ).split(' '),
);
