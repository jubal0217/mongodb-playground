import { createPlayground } from '../src';
import type { Playground } from '../src';

/** Tuesday 8 December 2026, 09:00 UTC. The web app passes the real time instead. */
export const START = Date.UTC(2026, 11, 8, 9, 0, 0) / 1000;

const servers = [0, 1, 2].map((k) => ({
  name: `mongodb${k}`,
  ip: `10.0.0.1${k}`,
  hostname: `mongodb${k}.example.net`,
}));

/** Playgrounds the transcripts can start from, by the name in their `#playground:` line. */
export const PLAYGROUNDS: Record<string, () => Playground> = {
  'one-server': () => createPlayground({ servers: servers.slice(0, 1), at: 0, start: START }),
  'fresh-server': () =>
    createPlayground({ servers: [{ name: 'mongodb0', ip: '10.0.0.10' }], at: 0, start: START }),
  laptop: () => createPlayground({ servers: servers.slice(0, 1), start: START }),
  'laptop-three-servers': () => createPlayground({ servers, start: START }),
  'three-servers': () => createPlayground({ servers, at: 0, start: START }),
  /** The replica set module's servers, which came with firewalld running. */
  'three-servers-firewalld': () =>
    createPlayground({
      servers: servers.map((s) => ({ ...s, firewalld: true })),
      at: 0,
      start: START,
    }),
  'laptop-three-servers-firewalld': () =>
    createPlayground({ servers: servers.map((s) => ({ ...s, firewalld: true })), start: START }),
};
