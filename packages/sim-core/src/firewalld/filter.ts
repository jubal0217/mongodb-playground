import type { Server } from '../playground';
import type { Common, Policy, Zone } from './config';
import type { FwRuntime } from './daemon';
import { SERVICES, runtime } from './daemon';
import { inSubnet, portInRange } from './ports';
import type { RichRule } from './rich';
import { parseRich } from './rich';

/**
 * What happens to a new TCP connection firewalld sees, by the order of its nftables chains
 * (firewalld 1.3.4): iptables-nft's own INPUT chain (direct rules) first, then policies with a
 * negative priority, then the zone the connection belongs to (its source, else its interface),
 * then policies with a positive priority, then the default reject. The outcomes were recorded
 * between containers running firewalld 1.3.4-20.el9_8 (fixtures/reference/firewalld-1.3.4):
 *
 * - `reject-host`: the default and REJECT targets, and `reject type="icmp-host-prohibited"`.
 *   The client gets "No route to host" (EHOSTUNREACH) after about a second.
 * - `reject-port`: a rich rule's plain `reject`, and a direct rule's `-j REJECT`. "Connection
 *   refused", as if nothing listened.
 * - `drop`: DROP targets, `drop` actions, panic mode. The client waits until it gives up.
 *
 * A direct ACCEPT doesn't open a port firewalld rejects: both tables see the packet.
 */
export type Verdict = 'accept' | 'reject-host' | 'reject-port' | 'reject-net' | 'drop';

/** The lab only has eth0; every connection between its machines arrives on it. */
const IFACE = 'eth0';

function rejectOf(type: string | undefined): Verdict {
  if (!type || /^(icmp-port-unreachable|port-unreach|tcp-reset|tcp-rst)$/.test(type))
    return 'reject-port';
  if (/^(icmp-net-unreachable|net-unreach|icmp-net-prohibited|net-prohib)$/.test(type))
    return 'reject-net';
  return 'reject-host';
}

const servicePorts = (name: string, seen = new Set<string>()): string[] => {
  if (seen.has(name)) return [];
  seen.add(name);
  const s = SERVICES[name];
  if (!s) return [];
  return [...(s.ports ?? []), ...(s.includes ?? []).flatMap((i) => servicePorts(i, seen))];
};

const tcpPort = (ports: string[], port: number) =>
  ports.some((p) => {
    const [range, proto] = p.split('/');
    return proto === 'tcp' && portInRange(String(port), range!);
  });

/** A new connection as the rules see it. `dst` is the server's own address. */
interface Packet {
  src: string;
  dst: string;
  port: number;
}

/** Whether a rich rule's matches (family, source, destination, element) take this connection. */
function richMatches(r: RichRule, { src, dst, port }: Packet): boolean {
  if (r.family === 'ipv6') return false;
  if (r.source) {
    if (!r.source.addr) return false;
    const inside = inSubnet(src, r.source.addr);
    if (inside === r.source.invert) return false;
  }
  if (r.destination) {
    if (!r.destination.addr) return false;
    if (inSubnet(dst, r.destination.addr) === r.destination.invert) return false;
  }
  const e = r.element;
  if (!e) return true;
  if (e.kind === 'port') return e.protocol === 'tcp' && portInRange(String(port), e.port);
  if (e.kind === 'service') return tcpPort(servicePorts(e.name), port);
  if (e.kind === 'protocol') return e.value === 'tcp' || e.value === '6';
  return false;
}

function richVerdict(r: RichRule): Verdict | null {
  const a = r.action;
  if (!a) return null;
  if (a.kind === 'reject') return rejectOf(a.type);
  if (a.kind === 'accept') return 'accept';
  if (a.kind === 'drop') return 'drop';
  return null;
}

const rules = (o: Common) => o.rules.map((s) => parseRich(s));

const allows = (o: Common, port: number) =>
  tcpPort(
    o.ports.map(([p, proto]) => `${p}/${proto}`),
    port,
  ) || o.services.some((s) => tcpPort(servicePorts(s), port));

/**
 * One zone or policy: rich rules with a negative priority, then deny rules, then allow rules
 * (services, ports, accepting rich rules), then positive priorities. Null: nothing decided.
 */
function evaluate(o: Common, p: Packet): Verdict | null {
  const rs = rules(o).filter((r) => richMatches(r, p));
  const byPriority = (a: RichRule, b: RichRule) => a.priority - b.priority;
  for (const r of rs.filter((x) => x.priority < 0).sort(byPriority)) {
    const v = richVerdict(r);
    if (v) return v;
  }
  for (const r of rs.filter((x) => x.priority === 0)) {
    const v = richVerdict(r);
    if (v && v !== 'accept') return v;
  }
  if (allows(o, p.port)) return 'accept';
  if (rs.some((r) => r.priority === 0 && richVerdict(r) === 'accept')) return 'accept';
  for (const r of rs.filter((x) => x.priority > 0).sort(byPriority)) {
    const v = richVerdict(r);
    if (v) return v;
  }
  return null;
}

function targetVerdict(target: string): Verdict | null {
  if (target === 'ACCEPT') return 'accept';
  if (target === 'DROP') return 'drop';
  if (target === '%%REJECT%%' || target === 'REJECT') return 'reject-host';
  return null;
}

/** The zone a connection from `src` belongs to: a matching source first, then the interface. */
export function zoneFor(rt: FwRuntime, src: string): string {
  for (const name of Object.keys(rt.zones).sort()) {
    if (rt.zones[name]!.sources.some((s) => inSubnet(src, s))) return name;
  }
  for (const name of Object.keys(rt.zones).sort()) {
    if (rt.zones[name]!.interfaces.includes(IFACE)) return name;
  }
  return rt.defaultZone;
}

function policiesFor(rt: FwRuntime, zone: string): [string, Policy][] {
  return Object.entries(rt.policies)
    .filter(
      ([, p]) =>
        p.egress.includes('HOST') && (p.ingress.includes(zone) || p.ingress.includes('ANY')),
    )
    .sort((a, b) => a[1].priority - b[1].priority);
}

/** Direct rules in iptables-nft's filter INPUT chain, for the forms the lab reads. */
function directVerdict(rt: FwRuntime, src: string, port: number): Verdict | null {
  for (const r of rt.direct.rules) {
    if (r.ipv !== 'ipv4' || r.table !== 'filter' || r.chain !== 'INPUT') continue;
    const a = r.args;
    const opt = (...names: string[]) => {
      const i = a.findIndex((x) => names.includes(x));
      return i >= 0 ? a[i + 1] : undefined;
    };
    const s = opt('-s', '--source', '--src');
    if (s && !inSubnet(src, s)) continue;
    const p = opt('-p', '--protocol');
    if (p && p !== 'tcp' && p !== 'all') continue;
    const dport = opt('--dport', '--destination-port');
    if (dport && !portInRange(String(port), dport.replace(':', '-'))) continue;
    const j = opt('-j', '--jump');
    if (j === 'DROP') return 'drop';
    if (j === 'REJECT') return 'reject-port';
    if (j === 'ACCEPT') return null;
  }
  return null;
}

export function verdict(sv: Server, now: number, src: string, port: number): Verdict {
  const rt = runtime(sv, now);
  if (!rt) return 'accept';
  if (rt.panic || rt.broken) return 'drop';
  const direct = directVerdict(rt, src, port);
  if (direct) return direct;
  const zone = zoneFor(rt, src);
  const z: Zone | undefined = rt.zones[zone];
  // The zone's files are gone from /usr/lib/firewalld: nothing opens the port.
  if (!z) return 'reject-host';
  const policies = policiesFor(rt, zone);
  const packet = { src, dst: sv.ip, port };
  for (const [, p] of policies.filter(([, x]) => x.priority < 0)) {
    const v = evaluate(p, packet) ?? targetVerdict(p.target);
    if (v) return v;
  }
  const v = evaluate(z, packet);
  if (v) return v;
  const t = targetVerdict(z.target);
  if (t) return t;
  for (const [, p] of policies.filter(([, x]) => x.priority > 0)) {
    const pv = evaluate(p, packet) ?? targetVerdict(p.target);
    if (pv) return pv;
  }
  return 'reject-host';
}

/** Whether the zone `src` falls in has `port` open, whatever another rule does about it. */
export function openInZone(sv: Server, now: number, src: string, port: number): boolean {
  const rt = runtime(sv, now);
  const zone = rt?.zones[zoneFor(rt, src)];
  return !rt || (!!zone && allows(zone, port));
}

/** The first rich rule in the zone `src` falls in that rejects or drops this connection. */
export function denyingRule(
  sv: Server,
  now: number,
  src: string,
  port: number,
): { zone: string; rule: string } | null {
  const rt = runtime(sv, now);
  if (!rt) return null;
  const zone = zoneFor(rt, src);
  const rule = rt.zones[zone]?.rules.find((text) => {
    const r = parseRich(text);
    const v = richMatches(r, { src, dst: sv.ip, port }) && richVerdict(r);
    return v && v !== 'accept';
  });
  return rule ? { zone, rule } : null;
}

/**
 * A packet of a connection that is already open. firewalld accepts established traffic before
 * its zones and policies, so only panic mode and direct rules (iptables-nft's own chain) still
 * stop it, as recorded: taking a source out of the zone left an open mongosh session working,
 * a direct DROP rule broke it. The lab also drops it while the reload bug leaves firewalld
 * broken.
 */
export function established(sv: Server, now: number, src: string, port: number): Verdict {
  const rt = runtime(sv, now);
  if (!rt) return 'accept';
  if (rt.panic || rt.broken) return 'drop';
  return directVerdict(rt, src, port) ?? 'accept';
}
