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
import type { Store } from './mongod/store';
import type { MongoshSession } from './mongosh/repl';
import type { NodeRepl, SetRuntime } from './replset/set';
import { nextRandom } from './rng';
import type { AndOr, Script } from './shell/parse';
import type { TunedState } from './tuned';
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
  /** Its SELinux context, when it isn't the policy's default for its path (see contexts.ts). */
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

/** One bash shell: whose it is, where it is, and what bash remembers. */
export interface ShellState {
  user: string;
  /** A login shell says "logout" when it exits; any other interactive shell says "exit". */
  login: boolean;
  home: string;
  cwd: string;
  oldCwd: string;
  vars: Record<string, string>;
  /** The names in `vars` that no program sees, as they were set without `export`. */
  unexported?: string[];
  /** The server's hostname when the shell started. Its prompt shows this one for good. */
  hostname?: string;
  /** `$?` */
  status: number;
  /** `$0` when it isn't the usual `-bash` or `bash`. */
  arg0?: string;
  /** Its process ID, for a server's login shell and the shells started inside it, else unset. */
  pid?: number;
  /** Limits set with ulimit, by option letter: [soft, hard], -1 for unlimited. */
  limits?: Record<string, [number, number]>;
  history: string[];
  /** How many of the lines in `history` are in ~/.bash_history already. */
  saved?: number;
  /** The rest of its line, to run when a question, an inner shell, ssh or mongosh ends. */
  rest?: Rest;
}

/**
 * What is left to run of a line: the rest of an `&&` / `||` list, then the commands after it,
 * then the lines pasted below it.
 */
export interface Rest {
  list: AndOr['rest'];
  script: Script;
  lines?: string[];
  /** On the laptop, the server whose ssh session it waits for. */
  server?: number;
}

/**
 * A machine the learner types on. The laptop (the learner's own computer, outside the lab) has
 * only these fields; a Server adds the rest.
 */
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
  /** The name typed for hostnamectl, when it had to be cleaned up to make the hostname. */
  prettyHostname?: string;
  /** The server's ED25519 host key as known_hosts shows it, and its SHA256 fingerprint. Made up. */
  hostKey: string;
  fingerprint: string;
  /** When cloud-user last logged in over SSH, in seconds since 1970, for sshd's "Last login". */
  lastLogin: number | null;
  /** Packages dnf installed or upgraded, by name. The image's own aren't listed until upgraded. */
  rpm: Record<string, InstalledPackage>;
  /**
   * What was typed here and worked, by any user, for the scenarios' checks: commands that exited
   * with status 0 or opened mongosh, and what mongosh ran without an error.
   */
  worked: {
    bash: string[];
    mongosh: string[];
    /** Commands from mongosh that access control turned down. */
    refused?: { command: string; db: string; user?: string }[];
    /** What mongod said of a mistake in its settings, once journalctl or systemctl showed it. */
    reasons?: string[];
    /** How many of `bash` were typed before the server last restarted. */
    beforeRestart?: number;
  };
  /** dnf's cache: when each repository's metadata was fetched (lab time), and the imported keys. */
  dnf: { fetched: Record<string, number>; keys: string[] };
  systemd: Systemd;
  /** The running mongod and the settings it started with, or null. */
  mongod: MongodRun | null;
  /** The made-up UUIDs in each data directory's file names, so a restart finds the same files. */
  mongodData: Record<string, string[]>;
  /** Users and documents, by data directory. */
  mongodStore?: Record<string, Store>;
  /** SELinux: the running mode, and the priorities each policy module is installed at. */
  selinux: { enforcing: boolean; modules: Record<string, number[]> };
  /** firewalld's runtime configuration while firewalld.service runs, else null. */
  firewalld: FwRuntime | null;
  /**
   * The firewall zone NetworkManager has in each interface's connection profile ('' for the
   * default zone). cloud-init's eth0 profile sets none.
   */
  nmZones: Record<string, string>;
  /** TuneD, once its profile changed. Until then it runs the image's own, virtual-guest. */
  tuned?: TunedState;
  /** When it last started, in seconds since 1970, if it restarted during the lab. */
  booted?: number;
  /** Its replica set config and state. Like local.system.replset, they outlast a mongod restart. */
  repl?: NodeRepl;
}

export interface InstalledPackage {
  /** version-release from the repository, with `epoch:` in front when the epoch isn't 0. */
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
  /** mongosh -p: the password for the login, asked before it connects. */
  | { kind: 'login'; argv: string[]; user: string }
  /** passwordPrompt() in mongosh: what was typed, and which of its statements asked. */
  | { kind: 'passwordPrompt'; src: string; at: number }
  | ({ kind: 'rm' } & RmState)
  | ({ kind: 'overwrite' } & CopyState)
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
 * How the terminal shows what is typed at a question: as it is, not at all, or as a star for each
 * character. mongosh shows stars.
 */
export type Echo = 'plain' | 'nothing' | 'stars';

const ECHO: Partial<Record<Ask['kind'], Echo>> = {
  password: 'nothing',
  polkit: 'nothing',
  login: 'stars',
  passwordPrompt: 'stars',
};
export const echoOf = (ask: Ask | null): Echo => (ask && ECHO[ask.kind]) ?? 'plain';

/** The files a waiting command's output goes to, when its line redirected it. */
export interface AskOutput {
  out?: string;
  err?: string;
}

/** rm between questions. */
export interface RmState {
  /** What is left to do. The first one is what rm asks about, unless it asks about `all`. */
  todo: {
    path: string;
    /** The path as rm shows it. */
    shown: string;
    /** One of rm's operands, or a directory whose contents have had their turn. */
    at?: 'operand' | 'end';
    /** Typed as `LINK/`: the directory's contents can go, but not what the name stands for. */
    link?: boolean;
  }[];
  /** rm -I's one question, for all of them. */
  all?: boolean;
  /** When to ask: always (-i), never (-f), or about what the user can't write. */
  ask: 'always' | 'never' | 'protected';
  /** -f: an operand that doesn't exist is no error. */
  ignoreMissing: boolean;
  recursive: boolean;
  verbose: boolean;
  dir: boolean;
  /** Directories that can't go, as something under them stays. rm doesn't ask about them. */
  kept: string[];
  user: string;
  status: number;
}

/** cp or mv between questions. */
export interface CopyState {
  prog: 'cp' | 'mv';
  /**
   * What is left to copy or move, with the paths as shown. The first one is what the question is
   * about. `end` is a copied directory's time, set for -p once its contents are there.
   */
  todo: {
    src: string;
    shown: string;
    to: string;
    toShown: string;
    /** One of the sources typed, not something inside one. */
    operand?: boolean;
    /** For something inside one: where that source is being copied to. */
    top?: { to: string; shown: string; toShown: string };
    end?: number;
  }[];
  /** Where the sources typed went so far, and which ones were done. */
  written: string[];
  copied: string[];
  /** What to do about a file that is already there: -i asks, -n skips it, mv -f never asks. */
  existing: 'ask' | 'skip' | 'replace' | 'default';
  recursive: boolean;
  preserve: boolean;
  /** A symbolic link is copied as a link. */
  links: boolean;
  force: boolean;
  verbose: boolean;
  user: string;
  status: number;
}

/**
 * Everything the lab knows. Plain JSON, so it can be saved, compared and sent to a worker.
 * Time comes from `clock` and randomness from `seed`, never from the machine running the sim.
 */
export interface Playground {
  schemaVersion: typeof SCHEMA_VERSION;
  /** When the lab started, in seconds since 1970 (UTC). */
  start: number;
  /**
   * Seconds since the lab started. It follows real time when the caller passes it to `exec`,
   * plus whatever simulated commands take.
   */
  clock: number;
  seed: number;
  /** Index into `servers` of the server the learner is logged in to, or null for the laptop. */
  at: number | null;
  /** Lines typed so far of a command that isn't finished (open quote, heredoc, trailing pipe). */
  pending: string[] | null;
  ask: Ask | null;
  askOutput?: AskOutput;
  laptop: Host;
  servers: Server[];
  replsets?: Record<string, SetRuntime>;
}

export interface ServerSpec {
  name: string;
  ip: string;
  /** Defaults to the image's own hostname until the learner sets one. */
  hostname?: string;
  /**
   * The server came with firewalld installed and running, as the replica set module's servers
   * do. Red Hat's KVM image leaves it out (docs/adr/0008-firewalld-on-the-image.md).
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
      worked: { bash: [], mongosh: [] },
    };
  });
  // After boot a RHEL 9 VM has used a couple of thousand PIDs and a few hundred job IDs.
  // Drawn after the host keys: drawing these first would change every seed's host keys.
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
  for (const sv of pg.servers) {
    sv.shell.pid = sv.systemd.nextPid - 1;
    nameShell(sv, sv.shell);
  }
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

/**
 * Gives a starting shell the server's name for its prompt, and $HOSTNAME. A login shell sets
 * $HOSTNAME in /etc/profile; any other takes the one of the shell it was started from.
 */
export function nameShell(host: Host, sh: ShellState, from?: ShellState): void {
  sh.hostname = host.hostname;
  sh.vars.HOSTNAME = from?.vars.HOSTNAME ?? host.hostname;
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
 * Moves the terminal to another server's login: each server keeps its own shell. Returns the
 * playground unchanged while a question or an unfinished line is open, or for a server that
 * doesn't exist.
 */
export function focusServer(playground: Playground, server: number): Playground {
  if (playground.ask || playground.pending || !playground.servers[server]) return playground;
  const next = clonePlayground(playground);
  next.at = server;
  return next;
}

export function currentHost(playground: Playground): Host {
  if (playground.at === null) return playground.laptop;
  const server = playground.servers[playground.at];
  if (!server) throw new Error(`no server ${playground.at}`);
  return server;
}

/** A deep copy through JSON: a value that isn't plain JSON (a Map, a Date) doesn't survive it. */
export function clonePlayground(playground: Playground): Playground {
  return JSON.parse(JSON.stringify(playground)) as Playground;
}
