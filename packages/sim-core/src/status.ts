import { verdict } from './firewalld/filter';
import { listening } from './net';
import type { Playground } from './playground';
import { firewall, installed } from './queries';
import type { MemberState } from './replset/set';
import { replSetName, running } from './replset/set';

/**
 * What another machine gets when it connects to a server's port 27017:
 *
 * - `blocked`: the firewall turns every other server away.
 * - `closed`: the firewall lets some through, but nothing listens on the port.
 * - `localhost`: mongod listens, but only for connections from the server itself.
 * - `only`: these servers (by index) get through and the rest don't.
 * - `members`: every server of the lab gets through, and hosts outside its network don't.
 * - `everyone`: any host gets through.
 */
export type PortStatus =
  'blocked' | 'closed' | 'localhost' | 'members' | 'everyone' | { only: number[] };

/** What a server's card shows. */
export interface ServerStatus {
  mongod: 'not-installed' | 'stopped' | 'failed' | 'running';
  /** Null when the lab has no other server to connect from. */
  port: PortStatus | null;
  /** Its state in the replica set it runs in, as the member itself holds it. */
  role: MemberState | null;
}

const PORT = 27017;
/** An address outside the lab's network, from a range kept for documentation (RFC 5737). */
const OUTSIDE = '203.0.113.1';

export function serverStatus(pg: Playground, server: number): ServerStatus {
  const sv = pg.servers[server]!;
  const failed = sv.systemd.units['mongod.service']?.active === 'failed';
  const set = replSetName(sv);
  return {
    mongod: sv.mongod
      ? 'running'
      : !installed(sv, 'mongodb-org-server')
        ? 'not-installed'
        : failed
          ? 'failed'
          : 'stopped',
    port: portStatus(pg, server),
    role: set !== undefined && running(sv, set) ? sv.repl!.state : null,
  };
}

function portStatus(pg: Playground, server: number): PortStatus | null {
  const sv = pg.servers[server]!;
  const others = pg.servers.map((_, k) => k).filter((k) => k !== server);
  if (!others.length) return null;
  const through = others.filter((k) => firewall(pg, k, server, PORT) === 'open');
  if (!through.length) return 'blocked';
  if (!listening(sv, sv.ip, PORT)) {
    return listening(sv, '127.0.0.1', PORT) ? 'localhost' : 'closed';
  }
  if (through.length < others.length) return { only: through };
  return verdict(sv, pg.clock, OUTSIDE, PORT) === 'accept' ? 'everyone' : 'members';
}
