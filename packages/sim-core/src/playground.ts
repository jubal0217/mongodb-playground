import {
  BASE_DIRS,
  BASE_LINKS,
  baseFiles,
  FILE_MODES,
  LOGIN_KEY,
  LOGIN_USER,
  RHEL_REPOS,
  SKEL,
  SKEL_TIME,
} from './image';
import type { FwRuntime } from './firewalld/daemon';
import { bootWithFirewalld } from './firewalld/install';
import type { MongodRun } from './mongod/process';
import type { MongoshSession } from './mongosh/repl';
import type { NodeRepl, SetRuntime } from './replset/set';
import { nextRandom } from './rng';
import type { Systemd } from './systemd/manager';

/** Bumped whenever a saved playground can no longer be read as is. */
export const SCHEMA_VERSION = 1;

export interface FileNode {
  content: string;
  owner: string;
  group: string;
  mode: number;
  /** The real size, for files whose content the lab doesn't hold (binaries from a package). */
  size?: number;
  /** A symbolic link: where it points. */
  link?: string;
  /** Last changed, in seconds since 1970. Without one, the image's build time. */
  mtime?: number;
  /** Its SELinux context, when it isn't the policy's default for its path (see selinux/context). */
  context?: string;
}

export interface DirNode {
  owner: string;
  group: string;
  mode: number;
  mtime?: number;
  context?: string;
}

export interface Fs {
  files: Record<string, FileNode>;
  dirs: Record<string, DirNode>;
}

/** One bash login: who is logged in, where they are, and what bash remembers. */
export interface ShellState {
  user: string;
  /** A login shell says "logout" when it exits; any other interactive shell says "exit". */
  login: boolean;
  home: string;
  cwd: string;
  oldCwd: string;
  vars: Record<string, string>;
  /** `$?` */
  status: number;
  /** Its process ID, given when something first asks (ps, $$). */
  pid?: number;
  /** Limits set with ulimit, by option letter: [soft, hard], -1 for unlimited. */
  limits?: Record<string, [number, number]>;
  history: string[];
}

/** The learner's own computer, outside the lab. It only has a shell. */
export interface Host {
  hostname: string;
  fs: Fs;
  /** The shell the learner types into. */
  shell: ShellState;
  /** Shells waiting underneath it, innermost last: `sudo -i` puts the login shell here. */
  outer: ShellState[];
  /** An open mongosh session, which takes what's typed until it ends. */
  mongosh?: MongoshSession;
}

export interface Server extends Host {
  /** The name the lab uses for this server, for example mongodb0. */
  name: string;
  ip: string;
  /** The server's ED25519 host key as known_hosts shows it, and its SHA256 fingerprint. Made up. */
  hostKey: string;
  fingerprint: string;
  /** When cloud-user last logged in over SSH (lab time), for sshd's "Last login" line. */
  lastLogin: number | null;
  /** The rpm database: installed packages by name. The image's own packages aren't listed. */
  rpm: Record<string, InstalledPackage>;
  /** dnf's cache: when each repository's metadata was fetched (lab time), and the imported keys. */
  dnf: { fetched: Record<string, number>; keys: string[] };
  /** systemd: loaded units, their state, the journal. */
  systemd: Systemd;
  /** The running mongod and the settings it started with, or null. */
  mongod: MongodRun | null;
  /** The made-up UUIDs in each data directory's file names, so a restart finds the same files. */
  mongodData: Record<string, string[]>;
  /** SELinux: the running mode, and the priorities each policy module is installed at. */
  selinux: { enforcing: boolean; modules: Record<string, number[]> };
  /** firewalld's runtime configuration while firewalld.service runs, else null. */
  firewalld: FwRuntime | null;
  /**
   * The firewall zone NetworkManager has in each interface's connection profile ('' for the
   * default zone). cloud-init's eth0 profile sets none.
   */
  nmZones: Record<string, string>;
  /** Its replica set config and state, kept with its data as local.system.replset is. */
  repl?: NodeRepl;
}

export interface InstalledPackage {
  /** epoch:version-release, as in the repository. */
  evr: string;
  arch: string;
  repo: string;
  /** Installed by name, or pulled in as a dependency (dnf remove cleans those up). */
  reason: 'user' | 'dependency';
  /** Lab time. */
  installedAt: number;
}

/** A question the terminal is waiting on, instead of a shell prompt. */
export type Ask =
  | {
      kind: 'hostkey';
      /** The server being connected to, and the user and host as typed. */
      target: number;
      user: string;
      host: string;
      /** A command to run instead of a login shell (`ssh host cmd`). */
      command: string | null;
    }
  | { kind: 'password'; user: string }
  /**
   * rm asking before it removes a file (with -i, or one the user can't write); the first operand
   * is the one asked about.
   */
  | {
      kind: 'rm';
      operands: string[];
      recursive: boolean;
      verbose: boolean;
      dir: boolean;
      interactive?: boolean;
      status: number;
    }
  /** polkit's text agent asking for root's password, for systemctl run without sudo. */
  | { kind: 'polkit'; verb: string; unit: string }
  | {
      kind: 'dnf';
      /** Waiting on "Is this ok" for an install or a removal, or on importing the repository's key. */
      step: 'confirm' | 'gpg' | 'remove';
      /** Package names to install or remove, and what dnf was told on the command line. */
      packages: string[];
      requested: string[];
      quiet: boolean;
      /** RHEL's own packages, not MongoDB's. */
      rhel?: boolean;
    };

/**
 * Everything the lab knows. Plain JSON, so it can be saved, compared and sent to a worker.
 * Time comes from `clock` and randomness from `seed`, never from the machine running the sim.
 */
export interface Playground {
  schemaVersion: typeof SCHEMA_VERSION;
  /** When the lab started, in seconds since 1970 (UTC). The web app passes the real time. */
  start: number;
  /**
   * Seconds since the lab started. It follows real time when the caller passes it to `exec`,
   * plus whatever simulated commands take; it never goes back.
   */
  clock: number;
  seed: number;
  /** Index into `servers` of the server the learner is logged in to, or null for the laptop. */
  at: number | null;
  /** Lines typed so far of a command that isn't finished (open quote, heredoc, trailing pipe). */
  pending: string[] | null;
  /** Set while a prompt such as ssh's host key question waits for an answer. */
  ask: Ask | null;
  laptop: Host;
  servers: Server[];
  /** Replica sets, by name: term, primary, elections. */
  replsets?: Record<string, SetRuntime>;
}

export interface ServerSpec {
  name: string;
  ip: string;
  /** Defaults to the image's own hostname until the learner sets one. */
  hostname?: string;
  /**
   * The server came with firewalld installed and running, as the replica set module's servers
   * do. Red Hat's KVM image leaves it out, so the OS module installs it as a step.
   */
  firewalld?: boolean;
}

export interface PlaygroundSpec {
  servers: ServerSpec[];
  /** When the lab starts, in seconds since 1970 (UTC). */
  start: number;
  /** Where the learner starts: a server index, or null for the laptop (the default). */
  at?: number | null;
  seed?: number;
}

export function makeShell(
  user: string,
  home: string,
  path: string,
  login = true,
  cwd = home,
): ShellState {
  return {
    user,
    login,
    home,
    cwd,
    oldCwd: cwd,
    vars: { HOME: home, USER: user, LOGNAME: user, SHELL: '/bin/bash', PATH: path },
    status: 0,
    history: [],
  };
}

function baseFs(boot: number): Fs {
  const fs: Fs = { files: {}, dirs: {} };
  for (const [path, mode] of BASE_DIRS) fs.dirs[path] = { owner: 'root', group: 'root', mode };
  for (const [path, content] of Object.entries(baseFiles(boot))) {
    fs.files[path] = { content, owner: 'root', group: 'root', mode: FILE_MODES[path] ?? 0o644 };
    // The kernel's own files date from boot.
    if (/^\/(proc|sys)\//.test(path)) fs.files[path]!.mtime = boot;
  }
  for (const [path, link] of Object.entries(BASE_LINKS)) {
    fs.files[path] = { content: '', owner: 'root', group: 'root', mode: 0o777, link };
  }
  const home = `/home/${LOGIN_USER}`;
  // cloud-init creates the login user and its home a few seconds into the first boot.
  fs.dirs[home] = { owner: LOGIN_USER, group: LOGIN_USER, mode: 0o700, mtime: boot + 11 };
  fs.files['/etc/sudoers.d/90-cloud-init-users']!.mtime = boot + 12;
  const own = { owner: LOGIN_USER, group: LOGIN_USER };
  for (const [name, content] of Object.entries(SKEL)) {
    fs.files[`${home}/${name}`] = { ...own, content, mode: 0o644, mtime: SKEL_TIME };
  }
  fs.dirs[`${home}/.ssh`] = { ...own, mode: 0o700, mtime: boot + 12 };
  fs.files[`${home}/.ssh/authorized_keys`] = {
    ...own,
    content: LOGIN_KEY,
    mode: 0o600,
    mtime: boot + 12,
  };
  return fs;
}

export function createPlayground(spec: PlaygroundSpec): Playground {
  if (spec.servers.length < 1 || spec.servers.length > 6) {
    throw new Error(`a lab has 1 to 6 servers, not ${spec.servers.length}`);
  }
  const home = `/home/${LOGIN_USER}`;
  const pg: Playground = {
    schemaVersion: SCHEMA_VERSION,
    start: Math.floor(spec.start),
    clock: 0,
    seed: (spec.seed ?? 1) >>> 0,
    at: spec.at ?? null,
    pending: null,
    ask: null,
    laptop: {
      hostname: 'laptop',
      fs: {
        files: {},
        dirs: {
          '/': { owner: 'root', group: 'root', mode: 0o755 },
          '/home': { owner: 'root', group: 'root', mode: 0o755 },
          '/home/you': { owner: 'you', group: 'you', mode: 0o755 },
        },
      },
      shell: makeShell('you', '/home/you', '/usr/bin:/bin'),
      outer: [],
    },
    servers: [],
  };
  pg.servers = spec.servers.map((s) => {
    const key = hostKey(pg);
    return {
      name: s.name,
      ip: s.ip,
      hostname: s.hostname ?? 'localhost.localdomain',
      fs: baseFs(pg.start - BOOT_LEAD),
      shell: loginShell(LOGIN_USER, home),
      outer: [],
      ...key,
      lastLogin: null,
      rpm: {},
      // The image's own repositories were fetched when the server registered at first boot.
      dnf: {
        fetched: Object.fromEntries(RHEL_REPOS.map((r) => [r.id, -BOOT_LEAD + 40])),
        keys: [],
      },
      systemd: { loaded: {}, units: {}, journal: [], nextPid: 0, nextJob: 0 },
      mongod: null,
      mongodData: {},
      // RHEL's targeted policy ships its own mongodb module, at the default priority.
      selinux: { enforcing: true, modules: { mongodb: [100] } },
      firewalld: null,
      nmZones: { eth0: '' },
    };
  });
  // After boot a RHEL 9 VM has used a couple of thousand PIDs and a few hundred job IDs.
  // Drawn after the host keys, so adding this didn't change the keys of existing labs.
  for (const server of pg.servers) {
    server.systemd.nextPid = 1600 + Math.floor(nextRandom(pg) * 400);
    server.systemd.nextJob = 280 + Math.floor(nextRandom(pg) * 60);
  }
  // firewalld starts early in boot, a few seconds in.
  spec.servers.forEach((s, k) => {
    if (s.firewalld) bootWithFirewalld(pg, pg.servers[k]!, (pg.start - BOOT_LEAD + 6) * 1000);
  });
  // Each server's login (a scenario opens a terminal on each) came just before the lab started:
  // its PIDs are among those already used.
  for (const sv of pg.servers) sv.shell.pid = sv.systemd.nextPid - 1;
  return pg;
}

/** The servers booted, and cloud-init ran, this long before the lab starts. Illustrative. */
export const BOOT_LEAD = 95;

/** What sshd starts for cloud-user: a login shell with the PATH from /etc/profile and ~/.bashrc. */
export function loginShell(user: string, home: string): ShellState {
  return makeShell(
    user,
    home,
    `${home}/.local/bin:${home}/bin:/usr/local/bin:/usr/bin:/usr/local/sbin:/usr/sbin`,
  );
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function base64(bytes: number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const chars = [18, 12, 6, 0].map((sh) => B64[(n >> sh) & 63]);
    out += chars.slice(0, Math.ceil((Math.min(3, bytes.length - i) * 8) / 6)).join('');
  }
  return out;
}

/** A made-up ED25519 host key: the real blob layout around 32 random bytes from the seed. */
function hostKey(pg: Playground): { hostKey: string; fingerprint: string } {
  const random = (n: number) => Array.from({ length: n }, () => Math.floor(nextRandom(pg) * 256));
  const name = [...'ssh-ed25519'].map((ch) => ch.charCodeAt(0));
  const blob = [0, 0, 0, name.length, ...name, 0, 0, 0, 32, ...random(32)];
  return { hostKey: base64(blob), fingerprint: base64(random(32)) };
}

/**
 * Moves the terminal to another server's login, as the lab's tabs do: each server keeps its own
 * shell. Returns the playground unchanged while a question or an unfinished line is open, or for
 * a server that doesn't exist.
 */
export function focusServer(playground: Playground, server: number): Playground {
  if (playground.ask || playground.pending || !playground.servers[server]) return playground;
  const next = clonePlayground(playground);
  next.at = server;
  return next;
}

/** The host the learner is typing on. */
export function currentHost(playground: Playground): Host {
  if (playground.at === null) return playground.laptop;
  const server = playground.servers[playground.at];
  if (!server) throw new Error(`no server ${playground.at}`);
  return server;
}

/** A deep copy. The playground is plain JSON, so this also proves it stays that way. */
export function clonePlayground(playground: Playground): Playground {
  return JSON.parse(JSON.stringify(playground)) as Playground;
}
