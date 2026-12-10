import type { Server } from '../playground';
import { journal } from '../systemd/manager';
import type { Common, Direct, DirectRule, ForwardPort, Policy, Port, Zone } from './config';
import {
  emptyDirect,
  emptyPolicy,
  emptyZone,
  readDirect,
  readPolicy,
  readZone,
  writeDirect,
  writePolicy,
  writeZone,
} from './config';
import { FwError } from './errors';
// firewalld's own files and data come from content/upstream: copied from the firewalld RPM, so
// they keep its license, GPL v2 or later (see content/upstream/README.md). This module reads them.
import upstream from '../../../../content/upstream/firewalld.json';
import {
  breakRange,
  checkIpMask,
  checkMac,
  coalesce,
  looksIp6,
  portInRange,
  rangeStr,
} from './ports';
import { parseRich, richStr, shQuote } from './rich';

/**
 * firewalld 1.3.4 as RHEL 9.8 runs it (FirewallBackend=nftables, FlushAllOnReload=yes), the
 * daemon's side: the runtime configuration while firewalld.service runs, the permanent one in
 * the XML files under /usr/lib/firewalld and /etc/firewalld, and the messages each operation
 * gives, from firewall/core/fw_zone.py, fw_policy.py and firewall/server/config_*.py. Every
 * warning and error goes to the journal and /var/log/firewalld, as the daemon logs them.
 *
 * NetworkManager owns eth0 on the KVM image, with no zone set in its connection: firewalld
 * binds eth0 to the default zone at start and again after every reload.
 */

export const VERSION = '1.3.4';

export interface ServiceDef {
  ports?: string[];
  protocols?: string[];
  sourcePorts?: string[];
  modules?: string[];
  destination?: Record<string, string>;
  includes?: string[];
  helpers?: string[];
}
export const SERVICES = upstream.services as Record<string, ServiceDef>;
export const PACKAGE_FILES: Record<string, string> = Object.fromEntries(
  Object.entries(upstream.files).map(([path, f]) => [path, f.text]),
);
export const HELPERS =
  'Q.931 RAS amanda ftp h323 irc netbios-ns pptp proto-gre sane sip snmp tftp'.split(' ');
export const ICMPTYPES = (
  'address-unreachable bad-header beyond-scope communication-prohibited destination-unreachable ' +
  'echo-reply echo-request failed-policy fragmentation-needed host-precedence-violation ' +
  'host-prohibited host-redirect host-unknown host-unreachable ip-header-bad mld-listener-done ' +
  'mld-listener-query mld-listener-report mld2-listener-report neighbour-advertisement ' +
  'neighbour-solicitation network-prohibited network-redirect network-unknown ' +
  'network-unreachable no-route packet-too-big parameter-problem port-unreachable ' +
  'precedence-cutoff protocol-unreachable redirect reject-route required-option-missing ' +
  'router-advertisement router-solicitation source-quench source-route-failed time-exceeded ' +
  'timestamp-reply timestamp-request tos-host-redirect tos-host-unreachable ' +
  'tos-network-redirect tos-network-unreachable ttl-zero-during-reassembly ' +
  'ttl-zero-during-transit unknown-header-type unknown-option'
).split(' ');

/** An element added with --timeout, and when (lab seconds) firewalld takes it out again. */
export interface Timed {
  until: number;
  obj: 'zone' | 'policy';
  name: string;
  el: El;
}

export interface FwRuntime {
  pid: number;
  zones: Record<string, Zone>;
  policies: Record<string, Policy>;
  direct: Direct;
  defaultZone: string;
  /** Interfaces NetworkManager put in the default zone; they follow it when it changes. */
  nmDefault: string[];
  logDenied: string;
  panic: boolean;
  /**
   * After the 1.3.4 reload bug (a reload while a --timeout element waits): the runtime zones
   * are gone and the reload's DROP policy stays, so new connections hang until a reload.
   */
  broken: boolean;
  timeouts: Timed[];
}

/** One thing a zone or policy holds, as firewall-cmd's options name it. */
export type El =
  | { k: 'service' | 'protocol' | 'icmp-block' | 'rule' | 'interface' | 'source'; v: string }
  | { k: 'ingress' | 'egress'; v: string }
  | { k: 'port' | 'source-port'; v: Port }
  | { k: 'forward-port'; v: ForwardPort }
  | { k: 'masquerade' | 'forward' | 'icmp-block-inversion' };

export interface Ctx {
  sv: Server;
  /** Now, in milliseconds since 1970, for the journal. */
  t: number;
  /** Now, in lab seconds, for timeouts. */
  now: number;
}

const ZONES = ['/usr/lib/firewalld/zones', '/etc/firewalld/zones'] as const;
const POLICIES = ['/usr/lib/firewalld/policies', '/etc/firewalld/policies'] as const;
const CONF = '/etc/firewalld/firewalld.conf';
const DIRECT = '/etc/firewalld/direct.xml';
const LOG = '/var/log/firewalld';

const parse = (s: string) => parseRich(s);

// --- logging ---

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** What firewalld logs: `WARNING: ...` or `ERROR: ...`, in the journal and its own log file. */
export function fwLog(d: Ctx, level: 'WARNING' | 'ERROR' | '', msg: string): void {
  const rt = d.sv.firewalld;
  if (!rt) return;
  const text = level ? `${level}: ${msg}` : msg;
  // journald drops the newline a syslog message ends with; the log file keeps it.
  journal(d.sv, d.t, 'firewalld', rt.pid, 'firewalld.service', text.replace(/\n+$/, ''));
  const date = new Date(d.t);
  const stamp =
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
  const f = d.sv.fs.files[LOG] ?? { content: '', owner: 'root', group: 'root', mode: 0o640 };
  f.content += `${stamp} ${text}\n`;
  d.sv.fs.files[LOG] = f;
}

/** Runs a D-Bus call: a FirewallError it raises is logged by the daemon, then passed on. */
export function call<T>(d: Ctx, fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof FwError) {
      if (e.code === null) fwLog(d, '', TRACEBACK[e.detail] ?? e.detail);
      else fwLog(d, e.soft ? 'WARNING' : 'ERROR', e.message);
    }
    throw e;
  }
}

/** The tracebacks 1.3.4 logs for its reload bug, as recorded. */
const PY = '/usr/lib/python3.9/site-packages/firewall';
const tb = (frames: [string, number, string, string][], last: string) =>
  'Traceback (most recent call last):\n' +
  frames
    .map(([f, l, fn, code]) => `  File "${PY}/${f}", line ${l}, in ${fn}\n    ${code}\n`)
    .join('') +
  last;
export const RELOAD_BUG = 'dictionary changed size during iteration';
export const NONE_GET = "'NoneType' object has no attribute 'get'";
const TRACEBACK: Record<string, string> = {
  [RELOAD_BUG]: tb(
    [
      ['server/decorators.py', 67, '_impl', 'return func(*args, **kwargs)'],
      ['server/firewalld.py', 307, 'reload', 'self.fw.reload()'],
      ['core/fw.py', 1172, 'reload', 'self.cleanup()'],
      ['core/fw.py', 795, 'cleanup', 'self.policy.cleanup()'],
      ['core/fw_policy.py', 36, 'cleanup', 'for _id in self._timeouts:'],
    ],
    `RuntimeError: ${RELOAD_BUG}`,
  ),
  [NONE_GET]: tb(
    [
      ['server/decorators.py', 67, '_impl', 'return func(*args, **kwargs)'],
      [
        'server/config_zone.py',
        241,
        'update',
        'self.obj = self.config.set_zone_config(self.obj, settings)',
      ],
      [
        'core/fw_config.py',
        830,
        'set_zone_config',
        'return self.set_zone_config_dict(obj, conf_dict)',
      ],
      [
        'core/fw_config.py',
        840,
        'set_zone_config_dict',
        'x.import_config_dict(conf, self.get_all_io_objects_dict())',
      ],
      [
        'core/fw_config.py',
        139,
        'get_all_io_objects_dict',
        'conf_dict["conf"]["FirewallBackend"] = self._firewalld_conf.get("FirewallBackend")',
      ],
    ],
    `AttributeError: ${NONE_GET}`,
  ),
};

// --- the permanent configuration, in the server's files ---

const xmlNames = (sv: Server, dir: string) =>
  Object.keys(sv.fs.files)
    .filter(
      (p) =>
        p.startsWith(`${dir}/`) && p.endsWith('.xml') && !p.slice(dir.length + 1).includes('/'),
    )
    .map((p) => p.slice(dir.length + 1, -4));

export function permZoneNames(sv: Server): string[] {
  return [...new Set(ZONES.flatMap((dir) => xmlNames(sv, dir)))].sort();
}

export function permPolicyNames(sv: Server): string[] {
  return [...new Set(POLICIES.flatMap((dir) => xmlNames(sv, dir)))].sort();
}

const fileOf = (sv: Server, dirs: readonly string[], name: string): string | null => {
  for (const dir of [...dirs].reverse()) {
    const f = sv.fs.files[`${dir}/${name}.xml`];
    if (f) return f.content;
  }
  return null;
};

export function permZone(sv: Server, name: string): Zone | null {
  const text = fileOf(sv, ZONES, name);
  if (text === null) return null;
  try {
    return readZone(text);
  } catch {
    return null;
  }
}

export function permPolicy(sv: Server, name: string): Policy | null {
  const text = fileOf(sv, POLICIES, name);
  if (text === null) return null;
  try {
    return readPolicy(text);
  } catch {
    return null;
  }
}

export const builtinZone = (sv: Server, name: string): boolean =>
  `${ZONES[0]}/${name}.xml` in sv.fs.files;
export const builtinPolicy = (sv: Server, name: string): boolean =>
  `${POLICIES[0]}/${name}.xml` in sv.fs.files;

/** zone_writer(): the file in /etc/firewalld, the one before it kept as .old. */
function save(sv: Server, path: string, content: string): void {
  const old = sv.fs.files[path];
  if (old) sv.fs.files[`${path}.old`] = { ...old };
  sv.fs.files[path] = { content, owner: 'root', group: 'root', mode: 0o644 };
}

/** What firewalld does to a file it no longer wants: renames it to .old. */
function retire(sv: Server, path: string): void {
  const f = sv.fs.files[path];
  if (!f) return;
  sv.fs.files[`${path}.old`] = f;
  delete sv.fs.files[path];
}

export const saveZone = (sv: Server, name: string, z: Zone) =>
  save(sv, `${ZONES[1]}/${name}.xml`, writeZone(z, parse));
export const savePolicy = (sv: Server, name: string, p: Policy) =>
  save(sv, `${POLICIES[1]}/${name}.xml`, writePolicy(p, parse));

export function permDirect(sv: Server): Direct {
  const f = sv.fs.files[DIRECT];
  if (!f) return emptyDirect();
  try {
    return readDirect(f.content);
  } catch {
    return emptyDirect();
  }
}
export const saveDirect = (sv: Server, d: Direct) => save(sv, DIRECT, writeDirect(d));

export function confGet(sv: Server, key: string, fallback: string): string {
  const text = sv.fs.files[CONF]?.content ?? '';
  const m = new RegExp(`^${key}=(.*)$`, 'm').exec(text);
  return m ? m[1]!.trim() : fallback;
}

function confSet(sv: Server, key: string, value: string): void {
  const f = sv.fs.files[CONF];
  if (!f) return;
  const re = new RegExp(`^${key}=.*$`, 'm');
  f.content = re.test(f.content)
    ? f.content.replace(re, `${key}=${value}`)
    : `${f.content}${key}=${value}\n`;
}

// --- the runtime configuration ---

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

function loadRuntime(sv: Server, rt: FwRuntime): void {
  rt.zones = {};
  for (const name of permZoneNames(sv)) {
    const z = permZone(sv, name);
    if (z) rt.zones[name] = z;
  }
  rt.policies = {};
  for (const name of permPolicyNames(sv)) {
    const p = permPolicy(sv, name);
    if (p) rt.policies[name] = p;
  }
  rt.direct = permDirect(sv);
  rt.defaultZone = confGet(sv, 'DefaultZone', 'public');
  if (!rt.zones[rt.defaultZone]) rt.defaultZone = 'public';
  rt.logDenied = confGet(sv, 'LogDenied', 'off');
  rt.timeouts = [];
  rt.broken = false;
  // NetworkManager tells firewalld the zone of each connection it has up.
  rt.nmDefault = [];
  for (const [iface, zone] of Object.entries(sv.nmZones)) {
    const target = zone && rt.zones[zone] ? zone : rt.defaultZone;
    for (const z of Object.values(rt.zones)) z.interfaces = z.interfaces.filter((i) => i !== iface);
    rt.zones[target]!.interfaces.push(iface);
    if (!zone) rt.nmDefault.push(iface);
  }
}

/** firewalld.service started (Type=dbus): the permanent configuration becomes the runtime one. */
export function startFirewalld(sv: Server, pid: number): void {
  const rt: FwRuntime = {
    pid,
    zones: {},
    policies: {},
    direct: emptyDirect(),
    defaultZone: 'public',
    nmDefault: [],
    logDenied: 'off',
    panic: false,
    broken: false,
    timeouts: [],
  };
  loadRuntime(sv, rt);
  sv.firewalld = rt;
  sv.fs.files[LOG] ??= { content: '', owner: 'root', group: 'root', mode: 0o640 };
}

/** Stopped: CleanupOnExit=yes takes its rules out, so nothing is filtered any more. */
export function stopFirewalld(sv: Server): void {
  sv.firewalld = null;
}

/** firewalld while it runs, with the --timeout elements whose time has come taken out. */
export function runtime(sv: Server, now: number): FwRuntime | null {
  const rt = sv.firewalld ?? null;
  if (!rt) return null;
  const due = rt.timeouts.filter((x) => x.until <= now);
  if (due.length) {
    rt.timeouts = rt.timeouts.filter((x) => x.until > now);
    for (const x of due) {
      const o = x.obj === 'zone' ? rt.zones[x.name] : rt.policies[x.name];
      if (o) removeQuiet(o, x.el);
    }
  }
  return rt;
}

function rtOf(d: Ctx): FwRuntime {
  const rt = runtime(d.sv, d.now);
  if (!rt) throw new FwError('NOT_RUNNING');
  return rt;
}

// --- checks shared by runtime and permanent ---

export function checkZoneName(d: Ctx, zone: string): string {
  const rt = rtOf(d);
  const z = zone || rt.defaultZone;
  if (rt.broken || !rt.zones[z]) throw new FwError('INVALID_ZONE', z);
  return z;
}

export function checkPolicyName(d: Ctx, policy: string): string {
  const rt = rtOf(d);
  if (rt.broken || !rt.policies[policy]) throw new FwError('INVALID_POLICY', policy);
  return policy;
}

const checkProtocol = (p: string) =>
  /^\d+$/.test(p)
    ? Number(p) <= 255
    : [
        'tcp',
        'udp',
        'icmp',
        'ipv6-icmp',
        'sctp',
        'dccp',
        'gre',
        'esp',
        'ah',
        'igmp',
        'vrrp',
        'ospf',
        'pim',
        'udplite',
        'ipip',
        'l2tp',
      ].includes(p);

const sourceOk = (s: string) =>
  checkIpMask(s) || looksIp6(s) || checkMac(s) || (s.startsWith('ipset:') && s.length > 6);

/** The service names a rich rule uses, and the ICMP types. */
function richRefs(rule: string): { service?: string; icmp?: string } {
  const r = parse(rule);
  if (r.element?.kind === 'service') return { service: r.element.name };
  if (r.element?.kind === 'icmp-block' || r.element?.kind === 'icmp-type')
    return { icmp: r.element.name };
  return {};
}

// --- generic element operations ---

type ListKey =
  'services' | 'ports' | 'protocols' | 'icmpBlocks' | 'rules' | 'sourcePorts' | 'forwardPorts';
const LIST: Record<string, ListKey | 'interfaces' | 'sources' | 'ingress' | 'egress'> = {
  service: 'services',
  port: 'ports',
  protocol: 'protocols',
  'icmp-block': 'icmpBlocks',
  rule: 'rules',
  'source-port': 'sourcePorts',
  'forward-port': 'forwardPorts',
  interface: 'interfaces',
  source: 'sources',
  ingress: 'ingress',
  egress: 'egress',
};
const FLAG = {
  masquerade: 'masquerade',
  forward: 'forward',
  'icmp-block-inversion': 'icmpBlockInversion',
} as const;

type Obj = Common & Partial<Zone> & Partial<Policy>;

function list(o: Obj, el: El): unknown[] {
  const key = LIST[el.k]!;
  return ((o as unknown as Record<string, unknown[]>)[key] ??= []);
}

/** How a runtime message names the element: `27017:tcp`, a service, a rule. */
export function label(el: El): string {
  if (!('v' in el)) return el.k;
  if (el.k === 'port' || el.k === 'source-port') return `${el.v[0]}:${el.v[1]}`;
  if (el.k === 'forward-port') return el.v.join(':');
  return el.v as string;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function has(o: Obj, el: El): boolean {
  if (!('v' in el)) return Boolean((o as unknown as Record<string, boolean>)[FLAG[el.k]]);
  if (el.k === 'port' || el.k === 'source-port') {
    return (list(o, el) as Port[]).some(
      ([p, proto]) => proto === el.v[1] && portInRange(el.v[0], p),
    );
  }
  if (el.k === 'rule') return o.rules.includes(richStr(parse(el.v)));
  return list(o, el).some((x) => same(x, el.v));
}

function addTo(o: Obj, el: El): void {
  if (!('v' in el)) {
    (o as unknown as Record<string, boolean>)[FLAG[el.k]] = true;
    return;
  }
  if (el.k === 'port' || el.k === 'source-port') {
    const l = list(o, el) as Port[];
    const mine = l.filter(([, proto]) => proto === el.v[1]).map(([p]) => p);
    const { added, removed } = coalesce(el.v[0], mine);
    for (const r of removed) {
      const i = l.findIndex(([p, proto]) => proto === el.v[1] && p === rangeStr(r));
      if (i >= 0) l.splice(i, 1);
    }
    for (const r of added) l.push([rangeStr(r), el.v[1]]);
    return;
  }
  list(o, el).push(el.k === 'rule' ? richStr(parse(el.v)) : el.v);
}

function removeQuiet(o: Obj, el: El): void {
  if (!('v' in el)) {
    (o as unknown as Record<string, boolean>)[FLAG[el.k]] = false;
    return;
  }
  if (el.k === 'port' || el.k === 'source-port') {
    const l = list(o, el) as Port[];
    const mine = l.filter(([, proto]) => proto === el.v[1]).map(([p]) => p);
    const { added, removed } = breakRange(el.v[0], mine);
    for (const r of removed) {
      const i = l.findIndex(([p, proto]) => proto === el.v[1] && p === rangeStr(r));
      if (i >= 0) l.splice(i, 1);
    }
    for (const r of added) l.push([rangeStr(r), el.v[1]]);
    return;
  }
  const v = el.k === 'rule' ? richStr(parse(el.v)) : el.v;
  const l = list(o, el);
  const i = l.findIndex((x) => same(x, v));
  if (i >= 0) l.splice(i, 1);
}

/** The checks firewalld runs before it accepts an element (check_service() and friends). */
function validateRuntime(d: Ctx, obj: 'zone' | 'policy', el: El): void {
  if (el.k === 'service' && !SERVICES[el.v]) throw new FwError('INVALID_SERVICE', el.v);
  if (el.k === 'protocol' && !checkProtocol(el.v)) throw new FwError('INVALID_PROTOCOL', el.v);
  if (el.k === 'icmp-block' && !ICMPTYPES.includes(el.v))
    throw new FwError('INVALID_ICMPTYPE', el.v);
  if (el.k === 'rule') {
    const refs = richRefs(el.v);
    if (refs.service && !SERVICES[refs.service]) throw new FwError('INVALID_SERVICE', refs.service);
    if (refs.icmp && !ICMPTYPES.includes(refs.icmp))
      throw new FwError('INVALID_ICMPTYPE', refs.icmp);
  }
  if (el.k === 'source' && !sourceOk(el.v)) throw new FwError('INVALID_ADDR', el.v);
  if ((el.k === 'ingress' || el.k === 'egress') && !['HOST', 'ANY'].includes(el.v)) {
    if (!rtOf(d).zones[el.v]) throw new FwError('INVALID_ZONE', el.v);
  }
  void obj;
}

const zoneOfSource = (zones: Record<string, Zone>, src: string) =>
  Object.keys(zones).find((n) => zones[n]!.sources.includes(src));
export const zoneOfInterface = (zones: Record<string, Zone>, iface: string) =>
  Object.keys(zones).find((n) => zones[n]!.interfaces.includes(iface));

const MSG_ON: Partial<Record<El['k'], string>> = {
  masquerade: 'masquerade',
  forward: 'forward',
  'icmp-block-inversion': 'icmp-block-inversion',
};

/** fw.add*() at runtime, with the timeout firewalld takes it out again after (0: never). */
export function rtAdd(d: Ctx, obj: 'zone' | 'policy', name: string, el: El, timeout = 0): void {
  call(d, () => {
    const rt = rtOf(d);
    const n = obj === 'zone' ? checkZoneName(d, name) : checkPolicyName(d, name);
    if (rt.panic) throw new FwError('PANIC_MODE');
    const o: Obj = obj === 'zone' ? rt.zones[n]! : rt.policies[n]!;
    if (el.k === 'source') {
      if (!sourceOk(el.v)) throw new FwError('INVALID_ADDR', el.v);
      const v = checkMac(el.v) ? el.v.toUpperCase() : el.v;
      if (o.sources?.includes(v))
        throw new FwError('ZONE_ALREADY_SET', `'${el.v}' already bound to '${n}'`);
      if (zoneOfSource(rt.zones, v))
        throw new FwError('ZONE_CONFLICT', `'${el.v}' already bound to a zone`);
      o.sources!.push(v);
      return;
    }
    if (el.k === 'interface') {
      const zoi = zoneOfInterface(rt.zones, el.v);
      if (zoi === n) throw new FwError('ZONE_ALREADY_SET', `'${el.v}' already bound to '${n}'`);
      if (zoi) throw new FwError('ZONE_CONFLICT', `'${el.v}' already bound to '${zoi}'`);
      o.interfaces!.push(el.v);
      return;
    }
    validateRuntime(d, obj, el);
    if (has(o, el)) {
      const flag = MSG_ON[el.k];
      throw new FwError(
        'ALREADY_ENABLED',
        flag ? `${flag} already enabled in '${n}'` : `'${label(el)}' already in '${n}'`,
      );
    }
    addTo(o, el);
    if (timeout > 0) rt.timeouts.push({ until: d.now + timeout, obj, name: n, el });
  });
}

export function rtRemove(d: Ctx, obj: 'zone' | 'policy', name: string, el: El): void {
  call(d, () => {
    const rt = rtOf(d);
    if (el.k === 'source' || el.k === 'interface') {
      if (rt.panic) throw new FwError('PANIC_MODE');
      const v = el.k === 'source' && checkMac(el.v) ? el.v.toUpperCase() : el.v;
      const z = el.k === 'source' ? zoneOfSource(rt.zones, v) : zoneOfInterface(rt.zones, v);
      if (z === undefined) {
        throw new FwError(
          el.k === 'source' ? 'UNKNOWN_SOURCE' : 'UNKNOWN_INTERFACE',
          `'${el.v}' is not in any zone`,
        );
      }
      const n = name ? checkZoneName(d, name) : z;
      if (z !== n) {
        throw new FwError(
          'ZONE_CONFLICT',
          el.k === 'source'
            ? `remove_source(${name}, ${el.v}): zos='${z}'`
            : `remove_interface(${name}, ${el.v}): zoi='${z}'`,
        );
      }
      removeQuiet(rt.zones[z]!, el);
      rt.nmDefault = rt.nmDefault.filter((i) => i !== el.v);
      return;
    }
    const n = obj === 'zone' ? checkZoneName(d, name) : checkPolicyName(d, name);
    if (rt.panic) throw new FwError('PANIC_MODE');
    const o: Obj = obj === 'zone' ? rt.zones[n]! : rt.policies[n]!;
    if (el.k === 'rule') parse(el.v);
    if (!has(o, el)) {
      const flag = MSG_ON[el.k];
      throw new FwError(
        'NOT_ENABLED',
        flag ? `${flag} not enabled in '${n}'` : `'${label(el)}' not in '${n}'`,
      );
    }
    removeQuiet(o, el);
    rt.timeouts = rt.timeouts.filter((x) => !(x.obj === obj && x.name === n && same(x.el, el)));
  });
}

export function rtQuery(d: Ctx, obj: 'zone' | 'policy', name: string, el: El): boolean {
  return call(d, () => {
    const rt = rtOf(d);
    const n = obj === 'zone' ? checkZoneName(d, name) : checkPolicyName(d, name);
    const o: Obj = obj === 'zone' ? rt.zones[n]! : rt.policies[n]!;
    if (el.k === 'rule') parse(el.v);
    if (el.k === 'source' && checkMac(el.v)) return o.sources!.includes(el.v.toUpperCase());
    return has(o, el);
  });
}

/** changeZoneOfInterface() and changeZoneOfSource() */
export function rtChange(d: Ctx, zone: string, el: { k: 'interface' | 'source'; v: string }): void {
  call(d, () => {
    const rt = rtOf(d);
    const n = checkZoneName(d, zone);
    if (rt.panic) throw new FwError('PANIC_MODE');
    if (el.k === 'source' && !sourceOk(el.v)) throw new FwError('INVALID_ADDR', el.v);
    const v = el.k === 'source' && checkMac(el.v) ? el.v.toUpperCase() : el.v;
    const old = el.k === 'source' ? zoneOfSource(rt.zones, v) : zoneOfInterface(rt.zones, v);
    if (old === n) {
      if (el.k === 'interface')
        throw new FwError('ZONE_ALREADY_SET', `'${el.v}' already bound to '${n}'`);
      return;
    }
    if (old) removeQuiet(rt.zones[old]!, { k: el.k, v });
    rt.zones[n]![el.k === 'source' ? 'sources' : 'interfaces'].push(v);
    rt.nmDefault = rt.nmDefault.filter((i) => i !== v);
  });
}

// --- the permanent side ---

export function pmZone(d: Ctx, name: string): Zone {
  const z = call(d, () => {
    const zone = permZone(d.sv, name);
    if (!zone) throw new FwError('INVALID_ZONE', name);
    return zone;
  });
  return z;
}

export function pmPolicy(d: Ctx, name: string): Policy {
  return call(d, () => {
    const p = permPolicy(d.sv, name);
    if (!p) throw new FwError('INVALID_POLICY', name);
    return p;
  });
}

/** check_config() as update() runs it on the new settings. */
function checkPermanent(d: Ctx, obj: 'zone' | 'policy', name: string, o: Obj): void {
  const who = obj === 'zone' ? 'Zone' : 'Policy';
  for (const s of o.services) {
    if (!SERVICES[s])
      throw new FwError('INVALID_SERVICE', `${who} '${name}': '${s}' not among existing services`);
  }
  for (const i of o.icmpBlocks) {
    if (!ICMPTYPES.includes(i)) {
      throw new FwError(
        'INVALID_ICMPTYPE',
        `${who} '${name}': '${i}' not among existing ICMP types`,
      );
    }
  }
  for (const p of o.protocols) if (!checkProtocol(p)) throw new FwError('INVALID_PROTOCOL', p);
  for (const r of o.rules) {
    const refs = richRefs(r);
    if (refs.service && !SERVICES[refs.service]) {
      throw new FwError(
        'INVALID_SERVICE',
        `${who} '${name}': '${refs.service}' not among existing services`,
      );
    }
    if (refs.icmp && !ICMPTYPES.includes(refs.icmp)) {
      throw new FwError(
        'INVALID_ICMPTYPE',
        `${who} '${name}': '${refs.icmp}' not among existing ICMP types`,
      );
    }
  }
  if (obj === 'zone') {
    for (const s of o.sources ?? []) {
      if (!sourceOk(s)) throw new FwError('INVALID_ADDR', `Zone '${name}': invalid source '${s}'`);
    }
    return;
  }
  for (const z of [...(o.ingress ?? []), ...(o.egress ?? [])]) {
    if (!['HOST', 'ANY'].includes(z) && !permZone(d.sv, z)) {
      throw new FwError('INVALID_ZONE', `Policy '${name}': '${z}' not among existing zones`);
    }
  }
  for (const key of ['ingress', 'egress'] as const) {
    const zs = o[key] ?? [];
    if (zs.length > 1 && zs.some((z) => z === 'HOST' || z === 'ANY')) {
      throw new FwError(
        'INVALID_ZONE',
        `Policy '${name}': '${key}_zones' may only contain one of: many regular zones, ANY, or HOST`,
      );
    }
  }
  if (o.ingress?.includes('HOST') && o.egress?.includes('HOST')) {
    throw new FwError(
      'INVALID_ZONE',
      `Policy '${name}': 'HOST' can only appear in either ingress or egress zones, but not both`,
    );
  }
}

function brokenPermanent(d: Ctx): void {
  if (d.sv.firewalld?.broken) throw new FwError(null, NONE_GET);
}

function permUpdate(d: Ctx, obj: 'zone' | 'policy', name: string, o: Obj, added?: El): void {
  brokenPermanent(d);
  checkPermanent(d, obj, name, o);
  if (obj === 'zone' && added && (added.k === 'source' || added.k === 'interface')) {
    for (const other of permZoneNames(d.sv)) {
      if (other === name) continue;
      const z = permZone(d.sv, other);
      const key = added.k === 'source' ? 'sources' : 'interfaces';
      if (z?.[key].includes(added.v)) throw new FwError('ZONE_CONFLICT', added.v);
    }
  }
  if (obj === 'zone') saveZone(d.sv, name, o as Zone);
  else savePolicy(d.sv, name, o as Policy);
}

export function pmAdd(d: Ctx, obj: 'zone' | 'policy', name: string, el: El): void {
  call(d, () => {
    const o: Obj = obj === 'zone' ? pmZone(d, name) : pmPolicy(d, name);
    if (el.k === 'rule') parse(el.v);
    if (has(o, el))
      throw new FwError(
        'ALREADY_ENABLED',
        'v' in el && el.k !== 'rule' ? label(el) : 'v' in el ? richStr(parse(el.v)) : el.k,
      );
    addTo(o, el);
    permUpdate(d, obj, name, o, el);
  });
}

export function pmRemove(d: Ctx, obj: 'zone' | 'policy', name: string, el: El): void {
  call(d, () => {
    const o: Obj = obj === 'zone' ? pmZone(d, name) : pmPolicy(d, name);
    if (el.k === 'rule') parse(el.v);
    if (!has(o, el))
      throw new FwError(
        'NOT_ENABLED',
        'v' in el && el.k !== 'rule' ? label(el) : 'v' in el ? richStr(parse(el.v)) : el.k,
      );
    removeQuiet(o, el);
    permUpdate(d, obj, name, o);
  });
}

export function pmQuery(d: Ctx, obj: 'zone' | 'policy', name: string, el: El): boolean {
  return call(d, () => {
    const o: Obj = obj === 'zone' ? pmZone(d, name) : pmPolicy(d, name);
    if (el.k === 'rule') parse(el.v);
    return has(o, el);
  });
}

/** Settings that aren't lists: a zone's or policy's target, a policy's priority. */
export function pmSetTarget(d: Ctx, obj: 'zone' | 'policy', name: string, target: string): void {
  call(d, () => {
    const o: Obj = obj === 'zone' ? pmZone(d, name) : pmPolicy(d, name);
    brokenPermanent(d);
    if (obj === 'zone' && !['default', 'ACCEPT', 'DROP', '%%REJECT%%'].includes(target)) {
      throw new FwError('INVALID_TARGET', `Zone '${name}': invalid target '${target}'`);
    }
    if (obj === 'policy' && !['CONTINUE', 'ACCEPT', 'DROP', 'REJECT'].includes(target)) {
      throw new FwError('INVALID_TARGET', `Policy '${name}': '${target}' is invalid target`);
    }
    o.target = target;
    permUpdate(d, obj, name, o);
  });
}

export function pmSetPriority(d: Ctx, name: string, priority: number): void {
  call(d, () => {
    const p = pmPolicy(d, name);
    brokenPermanent(d);
    if (priority === 0 || priority < -32768 || priority > 32767) {
      throw new FwError(
        'INVALID_PRIORITY',
        `Policy '${name}': ${priority} is invalid priority. Must be in range [-32768, 32767]. The following are reserved: [0]`,
      );
    }
    p.priority = priority;
    permUpdate(d, 'policy', name, p);
  });
}

export function pmNewPolicy(d: Ctx, name: string): void {
  call(d, () => {
    brokenPermanent(d);
    if (permPolicy(d.sv, name))
      throw new FwError('NAME_CONFLICT', `new_policy_object(): '${name}'`);
    if (permZone(d.sv, name)) {
      throw new FwError('NAME_CONFLICT', `Policy '${name}': Can't have the same name as a zone.`);
    }
    if (!/^[A-Za-z0-9_+-]{1,18}$/.test(name))
      throw new FwError('INVALID_NAME', `'${name}' is not a valid name`);
    savePolicy(d.sv, name, emptyPolicy());
  });
}

export function pmNewZone(d: Ctx, name: string): void {
  call(d, () => {
    brokenPermanent(d);
    if (permZone(d.sv, name)) throw new FwError('NAME_CONFLICT', `new_zone(): '${name}'`);
    if (permPolicy(d.sv, name)) {
      throw new FwError('NAME_CONFLICT', `Zone '${name}': Can't have the same name as a policy.`);
    }
    if (!/^[A-Za-z0-9_+-]{1,17}$/.test(name))
      throw new FwError('INVALID_NAME', `'${name}' is not a valid name`);
    saveZone(d.sv, name, emptyZone());
  });
}

export function pmDelete(d: Ctx, obj: 'zone' | 'policy', name: string): void {
  call(d, () => {
    if (obj === 'zone') {
      pmZone(d, name);
      if (builtinZone(d.sv, name)) throw new FwError('BUILTIN_ZONE', `'${name}' is built-in zone`);
      retire(d.sv, `${ZONES[1]}/${name}.xml`);
    } else {
      pmPolicy(d, name);
      if (builtinPolicy(d.sv, name))
        throw new FwError('BUILTIN_ZONE', `'${name}' is built-in policy`);
      retire(d.sv, `${POLICIES[1]}/${name}.xml`);
    }
  });
}

/** --load-zone-defaults: the file in /etc goes, the built-in one is used again. */
export function pmLoadDefaults(d: Ctx, obj: 'zone' | 'policy', name: string): void {
  call(d, () => {
    if (obj === 'zone') {
      pmZone(d, name);
      if (!builtinZone(d.sv, name))
        throw new FwError('NO_DEFAULTS', `'${name}' is not a built-in zone`);
      retire(d.sv, `${ZONES[1]}/${name}.xml`);
    } else {
      pmPolicy(d, name);
      retire(d.sv, `${POLICIES[1]}/${name}.xml`);
    }
  });
}

// --- whole-daemon operations ---

export function reload(d: Ctx): void {
  call(d, () => {
    const rt = rtOf(d);
    if (rt.broken) {
      loadRuntime(d.sv, rt);
      return;
    }
    if (rt.timeouts.length) {
      // fw_policy.cleanup() walks _timeouts while the GLib callbacks it cancels change it.
      rt.timeouts = [];
      rt.zones = {};
      rt.policies = {};
      rt.broken = true;
      throw new FwError(null, RELOAD_BUG);
    }
    loadRuntime(d.sv, rt);
  });
}

/** --runtime-to-permanent: each zone, policy and the direct rules that differ get written. */
export function runtimeToPermanent(d: Ctx): void {
  call(d, () => {
    const rt = rtOf(d);
    for (const [name, z] of Object.entries(rt.zones)) {
      const runtimeZone = clone(z);
      // NetworkManager keeps the zone of its interfaces itself.
      runtimeZone.interfaces = runtimeZone.interfaces.filter((i) => !(i in d.sv.nmZones));
      if (!same(runtimeZone, permZone(d.sv, name))) saveZone(d.sv, name, runtimeZone);
    }
    for (const [name, p] of Object.entries(rt.policies)) {
      if (!same(p, permPolicy(d.sv, name))) savePolicy(d.sv, name, p);
    }
    if (!same(rt.direct, permDirect(d.sv))) saveDirect(d.sv, rt.direct);
  });
}

export function resetToDefaults(d: Ctx): void {
  call(d, () => {
    for (const name of xmlNames(d.sv, ZONES[1])) retire(d.sv, `${ZONES[1]}/${name}.xml`);
    for (const name of xmlNames(d.sv, POLICIES[1])) retire(d.sv, `${POLICIES[1]}/${name}.xml`);
  });
  reload(d);
}

export function setDefaultZone(d: Ctx, zone: string): void {
  call(d, () => {
    const rt = rtOf(d);
    if (rt.broken || !rt.zones[zone]) throw new FwError('INVALID_ZONE', zone);
    if (zone === rt.defaultZone) throw new FwError('ZONE_ALREADY_SET', zone);
    const old = rt.defaultZone;
    for (const iface of rt.nmDefault) {
      rt.zones[old]!.interfaces = rt.zones[old]!.interfaces.filter((i) => i !== iface);
      rt.zones[zone]!.interfaces.push(iface);
    }
    rt.defaultZone = zone;
    confSet(d.sv, 'DefaultZone', zone);
  });
}

export function setLogDenied(d: Ctx, value: string): void {
  call(d, () => {
    const rt = rtOf(d);
    const values = ['all', 'unicast', 'broadcast', 'multicast', 'off'];
    if (!values.includes(value)) {
      throw new FwError(
        'INVALID_VALUE',
        `'${value}', choose from 'all','unicast','broadcast','multicast','off'`,
      );
    }
    if (value === rt.logDenied) throw new FwError('ALREADY_SET', value);
    rt.logDenied = value;
    confSet(d.sv, 'LogDenied', value);
    // Setting it reloads the rules, which the broken runtime can't do.
    if (rt.broken) throw new FwError(null, RELOAD_BUG);
  });
}

export function setPanic(d: Ctx, on: boolean): void {
  call(d, () => {
    const rt = rtOf(d);
    if (on && rt.panic) throw new FwError('ALREADY_ENABLED', 'panic mode already enabled');
    if (!on && !rt.panic) throw new FwError('NOT_ENABLED', 'panic mode is not enabled');
    rt.panic = on;
  });
}

/** The interfaces NetworkManager puts in the default zone at runtime, for --list-all. */
export const activeZones = (rt: FwRuntime): string[] =>
  Object.keys(rt.zones)
    .sort()
    .filter((n) => rt.zones[n]!.interfaces.length || rt.zones[n]!.sources.length);

/** get_active_policies_not_derived_from_zone(): both ends in an active zone, HOST or ANY. */
export function activePolicies(rt: FwRuntime): string[] {
  const live = new Set([...activeZones(rt), 'HOST', 'ANY']);
  return Object.keys(rt.policies)
    .sort()
    .filter(
      (n) =>
        rt.policies[n]!.ingress.some((z) => live.has(z)) &&
        rt.policies[n]!.egress.some((z) => live.has(z)),
    );
}

// --- direct rules ---

const TABLES: Record<string, Record<string, string[]>> = {
  ipv4: {
    filter: ['INPUT', 'OUTPUT', 'FORWARD'],
    nat: ['PREROUTING', 'POSTROUTING', 'OUTPUT', 'INPUT'],
    mangle: ['PREROUTING', 'POSTROUTING', 'INPUT', 'OUTPUT', 'FORWARD'],
    raw: ['PREROUTING', 'OUTPUT'],
    security: ['INPUT', 'OUTPUT', 'FORWARD'],
  },
};
TABLES.ipv6 = TABLES.ipv4!;
TABLES.eb = {
  filter: ['INPUT', 'OUTPUT', 'FORWARD'],
  nat: ['PREROUTING', 'POSTROUTING', 'OUTPUT'],
  broute: ['BROUTING'],
};
const TARGETS = new Set([
  'ACCEPT',
  'DROP',
  'REJECT',
  'RETURN',
  'LOG',
  'MARK',
  'DNAT',
  'SNAT',
  'MASQUERADE',
  'REDIRECT',
  'NFLOG',
  'CT',
  'TCPMSS',
  'CONNMARK',
  'NOTRACK',
  'AUDIT',
  'QUEUE',
  'NFQUEUE',
  'CHECKSUM',
  'TRACE',
]);

/** Python's repr() of the args tuple, as the direct messages show it. */
const tuple = (args: string[]) =>
  args.length === 1 ? `('${args[0]}',)` : `(${args.map((a) => `'${a}'`).join(', ')})`;

function checkTable(ipv: string, table: string): void {
  if (!TABLES[ipv]?.[table])
    throw new FwError('INVALID_TABLE', `invalid table '${table}' for ipv '${ipv}'`);
}

const restoreFailed = (detail: string) => {
  return new FwError('COMMAND_FAILED', `'/usr/sbin/iptables-restore -w -n' failed: ${detail}\n`);
};

/** What iptables-restore says about a rule the kernel won't take, as recorded on RHEL 9.8. */
function checkRule(direct: Direct, r: DirectRule): void {
  const chains = [
    ...TABLES[r.ipv]![r.table]!,
    ...direct.chains.filter(([i, t]) => i === r.ipv && t === r.table).map(([, , c]) => c),
  ];
  if (!chains.includes(r.chain)) {
    throw restoreFailed('iptables-restore: line 2 failed: No chain/target/match by that name.');
  }
  const j = r.args.indexOf('-j');
  const target = j >= 0 ? r.args[j + 1] : undefined;
  if (target !== undefined && !TARGETS.has(target) && !chains.includes(target)) {
    throw restoreFailed(
      `iptables-restore v1.8.10 (nf_tables): Chain '${target}' does not exist\n` +
        'Error occurred at line: 3\n' +
        "Try `iptables-restore -h' or 'iptables-restore --help' for more information.",
    );
  }
}

/** Both the daemon's own line and the error it hands back get logged for a failed restore. */
function logRestore(d: Ctx, e: unknown): void {
  if (e instanceof FwError && e.code === 'COMMAND_FAILED')
    fwLog(d, 'ERROR', e.detail.replace(/\n$/, ''));
}

export function directOf(d: Ctx, permanent: boolean): Direct {
  return permanent ? permDirect(d.sv) : rtOf(d).direct;
}

function storeDirect(d: Ctx, permanent: boolean, direct: Direct): void {
  if (permanent) {
    brokenPermanent(d);
    saveDirect(d.sv, direct);
  } else rtOf(d).direct = direct;
}

export function directAddRule(d: Ctx, permanent: boolean, r: DirectRule): void {
  call(d, () => {
    const direct = clone(directOf(d, permanent));
    checkTable(r.ipv, r.table);
    const key = `${r.ipv}:${r.table}:${r.chain}`;
    const dup = direct.rules.some((x) =>
      same(
        [x.ipv, x.table, x.chain, x.priority, x.args],
        [r.ipv, r.table, r.chain, r.priority, r.args],
      ),
    );
    if (dup) throw new FwError('ALREADY_ENABLED', `rule '${tuple(r.args)}' already is in '${key}'`);
    if (!permanent) {
      if (rtOf(d).panic) throw new FwError('PANIC_MODE');
      try {
        checkRule(direct, r);
      } catch (e) {
        logRestore(d, e);
        throw e;
      }
    }
    direct.rules.push(r);
    direct.rules.sort((a, b) => a.priority - b.priority);
    storeDirect(d, permanent, direct);
  });
}

export function directRemoveRule(d: Ctx, permanent: boolean, r: DirectRule): void {
  call(d, () => {
    const direct = clone(directOf(d, permanent));
    checkTable(r.ipv, r.table);
    const i = direct.rules.findIndex((x) =>
      same(
        [x.ipv, x.table, x.chain, x.priority, x.args],
        [r.ipv, r.table, r.chain, r.priority, r.args],
      ),
    );
    if (i < 0)
      throw new FwError(
        'NOT_ENABLED',
        `rule '${tuple(r.args)}' is not in '${r.ipv}:${r.table}:${r.chain}'`,
      );
    direct.rules.splice(i, 1);
    storeDirect(d, permanent, direct);
  });
}

export function directRemoveRules(
  d: Ctx,
  permanent: boolean,
  ipv: string,
  table: string,
  chain: string,
): void {
  call(d, () => {
    const direct = clone(directOf(d, permanent));
    checkTable(ipv, table);
    direct.rules = direct.rules.filter(
      (x) => !(x.ipv === ipv && x.table === table && x.chain === chain),
    );
    storeDirect(d, permanent, direct);
  });
}

export function directChain(
  d: Ctx,
  permanent: boolean,
  add: boolean,
  ipv: string,
  table: string,
  chain: string,
): void {
  call(d, () => {
    const direct = clone(directOf(d, permanent));
    checkTable(ipv, table);
    const i = direct.chains.findIndex((c) => same(c, [ipv, table, chain]));
    if (add) {
      if (TABLES[ipv]![table]!.includes(chain))
        throw new FwError('BUILTIN_CHAIN', `chain '${chain}' is built-in chain`);
      if (i >= 0)
        throw new FwError('ALREADY_ENABLED', `chain '${chain}' already is in '${ipv}:${table}'`);
      direct.chains.push([ipv, table, chain]);
    } else {
      if (i < 0) throw new FwError('NOT_ENABLED', `chain '${chain}' is not in '${ipv}:${table}'`);
      direct.chains.splice(i, 1);
    }
    storeDirect(d, permanent, direct);
  });
}

export function directPassthrough(
  d: Ctx,
  permanent: boolean,
  add: boolean,
  ipv: string,
  args: string[],
): void {
  call(d, () => {
    const direct = clone(directOf(d, permanent));
    const i = direct.passthroughs.findIndex((p) => same(p, [ipv, args]));
    if (add) {
      if (i >= 0)
        throw new FwError(
          'ALREADY_ENABLED',
          `passthrough '${args.map(shQuote).join(' ')}', '${ipv}'`,
        );
      direct.passthroughs.push([ipv, args]);
    } else {
      if (i < 0)
        throw new FwError('NOT_ENABLED', `passthrough '${args.map(shQuote).join(' ')}', '${ipv}'`);
      direct.passthroughs.splice(i, 1);
    }
    storeDirect(d, permanent, direct);
  });
}
