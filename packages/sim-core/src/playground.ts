import { BASE_DIRS, BASE_FILES, FILE_MODES, LOGIN_USER } from './image';

/** Bumped whenever a saved playground can no longer be read as is. */
export const SCHEMA_VERSION = 1;

export interface FileNode {
  content: string;
  owner: string;
  group: string;
  mode: number;
}

export interface DirNode {
  owner: string;
  group: string;
  mode: number;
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
}

export interface Server extends Host {
  /** The name the lab uses for this server, for example mongodb0. */
  name: string;
  ip: string;
}

/**
 * Everything the lab knows. Plain JSON, so it can be saved, compared and sent to a worker.
 * Time comes from `clock` and randomness from `seed`, never from the machine running the sim.
 */
export interface Playground {
  schemaVersion: typeof SCHEMA_VERSION;
  /** Seconds since the lab started. */
  clock: number;
  seed: number;
  /** Index into `servers` of the server the learner is logged in to, or null for the laptop. */
  at: number | null;
  /** Lines typed so far of a command that isn't finished (open quote, heredoc, trailing pipe). */
  pending: string[] | null;
  laptop: Host;
  servers: Server[];
}

export interface ServerSpec {
  name: string;
  ip: string;
  /** Defaults to the image's own hostname until the learner sets one. */
  hostname?: string;
}

export interface PlaygroundSpec {
  servers: ServerSpec[];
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

function baseFs(): Fs {
  const fs: Fs = { files: {}, dirs: {} };
  for (const [path, mode] of BASE_DIRS) fs.dirs[path] = { owner: 'root', group: 'root', mode };
  for (const [path, content] of Object.entries(BASE_FILES)) {
    fs.files[path] = { content, owner: 'root', group: 'root', mode: FILE_MODES[path] ?? 0o644 };
  }
  const home = `/home/${LOGIN_USER}`;
  fs.dirs[home] = { owner: LOGIN_USER, group: LOGIN_USER, mode: 0o700 };
  return fs;
}

export function createPlayground(spec: PlaygroundSpec): Playground {
  if (spec.servers.length < 1 || spec.servers.length > 6) {
    throw new Error(`a lab has 1 to 6 servers, not ${spec.servers.length}`);
  }
  const home = `/home/${LOGIN_USER}`;
  const path = `${home}/.local/bin:${home}/bin:/usr/local/bin:/usr/bin:/usr/local/sbin:/usr/sbin`;
  return {
    schemaVersion: SCHEMA_VERSION,
    clock: 0,
    seed: (spec.seed ?? 1) >>> 0,
    at: spec.at ?? null,
    pending: null,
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
    servers: spec.servers.map((s) => ({
      name: s.name,
      ip: s.ip,
      hostname: s.hostname ?? 'localhost.localdomain',
      fs: baseFs(),
      shell: makeShell(LOGIN_USER, home, path),
      outer: [],
    })),
  };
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
