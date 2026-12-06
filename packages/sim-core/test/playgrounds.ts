import { createPlayground } from '../src';
import type { Playground } from '../src';

const servers = [0, 1, 2].map((k) => ({
  name: `mongodb${k}`,
  ip: `10.0.0.1${k}`,
  hostname: `mongodb${k}.example.net`,
}));

/** Playgrounds the transcripts can start from, by the name in their `#playground:` line. */
export const PLAYGROUNDS: Record<string, () => Playground> = {
  'one-server': () => createPlayground({ servers: servers.slice(0, 1), at: 0 }),
  'fresh-server': () =>
    createPlayground({ servers: [{ name: 'mongodb0', ip: '10.0.0.10' }], at: 0 }),
  laptop: () => createPlayground({ servers: servers.slice(0, 1) }),
  'three-servers': () => createPlayground({ servers, at: 0 }),
};
