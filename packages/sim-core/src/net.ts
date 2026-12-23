import { established, verdict } from './firewalld/filter';
import type { Host, Playground, Server } from './playground';

/**
 * A TCP connection between the lab's machines: the firewall on the target decides first, then
 * whether anything listens on the port. The outcomes and how long each takes, net-unreach
 * aside, were recorded between containers running firewalld 1.3.4-20.el9_8
 * (fixtures/reference/firewalld-1.3.4/connections.txt).
 */
export type Outcome = 'ok' | 'refused' | 'no-route' | 'net-unreach' | 'timeout';

export const LAPTOP_IP = '10.0.0.1';

export const addressOf = (pg: Playground, from: Host): string =>
  from === pg.laptop ? LAPTOP_IP : (from as Server).ip;

/** How long the client waits for each outcome, in seconds. Linux retries a SYN with no answer
 * for 2m14s (tcp_syn_retries 6); an ICMP host-prohibited answer takes about a second. */
export const WAIT: Record<Outcome, number> = {
  ok: 0,
  refused: 0,
  'no-route': 1,
  'net-unreach': 1,
  timeout: 134,
};

/** Whether something on `server` listens on `ip:port`: sshd on 22, mongod where bindIp says. */
export function listening(server: Server, ip: string, port: number): boolean {
  if (port === 22) return true;
  const m = server.mongod;
  return !!m && m.listen.some((l) => l === `${ip}:${port}` || l === `0.0.0.0:${port}`);
}

/** A new connection from `from` to `target` on `port`; `loopback` when it stays on one machine. */
export function connect(
  pg: Playground,
  from: Host,
  target: Server,
  port: number,
  loopback = false,
): Outcome {
  if (loopback) return listening(target, '127.0.0.1', port) ? 'ok' : 'refused';
  // To its own address a server talks over lo, which firewalld doesn't filter.
  if (from === target) return listening(target, target.ip, port) ? 'ok' : 'refused';
  switch (verdict(target, pg.clock, addressOf(pg, from), port)) {
    case 'accept':
      return listening(target, target.ip, port) ? 'ok' : 'refused';
    case 'reject-port':
      return 'refused';
    case 'reject-host':
      return 'no-route';
    case 'reject-net':
      return 'net-unreach';
    case 'drop':
      return 'timeout';
  }
}

/** The text C's strerror() gives for each failure, as ssh and bash print it. */
export const STRERROR: Record<Exclude<Outcome, 'ok'>, string> = {
  refused: 'Connection refused',
  'no-route': 'No route to host',
  'net-unreach': 'Network is unreachable',
  timeout: 'Connection timed out',
};

/** Whether a connection already open from `from` to `target` still gets its packets through. */
export function stillOpen(pg: Playground, from: Host, target: Server, port: number): Outcome {
  if (from === target) return 'ok';
  switch (established(target, pg.clock, addressOf(pg, from), port)) {
    case 'accept':
      return 'ok';
    case 'drop':
      return 'timeout';
    default:
      return 'refused';
  }
}
