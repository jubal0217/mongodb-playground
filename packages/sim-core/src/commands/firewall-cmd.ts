import type { Port, ForwardPort, Policy, Zone } from '../firewalld/config';
import type { Ctx, El, FwRuntime } from '../firewalld/daemon';
import {
  HELPERS,
  ICMPTYPES,
  SERVICES,
  VERSION,
  activePolicies,
  activeZones,
  call,
  checkPolicyName,
  checkZoneName,
  directAddRule,
  directChain,
  directOf,
  directPassthrough,
  directRemoveRule,
  directRemoveRules,
  permPolicyNames,
  permZone,
  permZoneNames,
  pmAdd,
  pmDelete,
  pmLoadDefaults,
  pmNewPolicy,
  pmNewZone,
  pmPolicy,
  pmQuery,
  pmRemove,
  pmSetPriority,
  pmSetTarget,
  pmZone,
  reload,
  resetToDefaults,
  rtAdd,
  rtChange,
  rtQuery,
  rtRemove,
  runtime,
  runtimeToPermanent,
  setDefaultZone,
  setLogDenied,
  setPanic,
  zoneOfInterface,
} from '../firewalld/daemon';
import { CODES, FwError } from '../firewalld/errors';
import { checkPort, portRange } from '../firewalld/ports';
import { shQuote, splitArgs } from '../firewalld/rich';
import { USAGE } from '../firewalld/usage';
import type { Server } from '../playground';
import type { Call, Cmd } from '../shell/run';

/**
 * firewall-cmd from firewalld 1.3.4, ported from the script itself: its argparse options and
 * their groups (so "not allowed with" and "unrecognized arguments" come out the same), its
 * checks in their order, and its output (firewall/command.py). The daemon side is in
 * src/firewalld. firewall-cmd only talks to a running firewalld, as on a real server.
 */

const USAGE_LINE =
  "usage: 'firewall-cmd --help' for usage information or see firewall-cmd(1) man page\n";

type Kind = 'flag' | 'one' | 'append' | 'n1' | 'n2' | 'n3' | 'rest' | 'star';
interface Opt {
  strings: string[];
  dest: string;
  kind: Kind;
  group: string | null;
}

const OPTS: Opt[] = [];
function opt(group: string | null, kind: Kind, ...strings: string[]): void {
  const long = strings.find((s) => s.startsWith('--'))!;
  OPTS.push({ strings, dest: long.slice(2).replace(/-/g, '_'), kind, group });
}
const flags = (group: string | null, names: string) => {
  for (const n of names.split(' ')) opt(group, 'flag', `--${n}`);
};
const ones = (group: string | null, names: string) => {
  for (const n of names.split(' ')) opt(group, 'one', `--${n}`);
};
const appends = (group: string | null, names: string) => {
  for (const n of names.split(' ')) opt(group, 'append', `--${n}`);
};

// The order and groups of firewall-cmd's parser.add_argument() calls.
opt('output', 'flag', '-v', '--verbose');
opt('output', 'flag', '-q', '--quiet');
opt('standalone', 'flag', '-h', '--help');
opt('standalone', 'flag', '-V', '--version');
flags(
  'standalone',
  'state reload complete-reload runtime-to-permanent reset-to-defaults check-config get-ipset-types get-log-denied',
);
ones('standalone', 'set-log-denied');
flags('standalone', 'get-automatic-helpers');
ones('standalone', 'set-automatic-helpers');
flags(
  'standalone',
  'panic-on panic-off query-panic lockdown-on lockdown-off query-lockdown get-default-zone',
);
ones('standalone', 'set-default-zone');
flags(
  'standalone',
  'get-zones get-policies get-services get-icmptypes get-active-zones get-active-policies',
);
appends('standalone', 'get-zone-of-interface get-zone-of-source');
flags('standalone', 'list-all-zones list-all-policies');
ones('standalone', 'info-zone info-policy info-service info-icmptype info-ipset info-helper');
ones(
  'config',
  'new-icmptype new-icmptype-from-file delete-icmptype load-icmptype-defaults new-service new-service-from-file ' +
    'delete-service load-service-defaults new-zone new-zone-from-file delete-zone load-zone-defaults new-policy ' +
    'new-policy-from-file delete-policy load-policy-defaults new-ipset new-ipset-from-file delete-ipset ' +
    'load-ipset-defaults new-helper new-helper-from-file delete-helper load-helper-defaults path-zone path-policy ' +
    'path-service path-icmptype path-ipset path-helper',
);
ones(null, 'name');
for (const what of ['command', 'context', 'uid', 'user']) {
  flags('lockdown', `list-lockdown-whitelist-${what}s`);
  appends(
    'lockdown',
    `add-lockdown-whitelist-${what} remove-lockdown-whitelist-${what} query-lockdown-whitelist-${what}`,
  );
}
flags(null, 'permanent');
ones(null, 'zone policy timeout');
appends('zp', 'add-interface remove-interface query-interface');
opt('zp', 'append', '--change-interface', '--change-zone');
flags('zp', 'list-interfaces');
appends('zp', 'add-source remove-source query-source change-source');
flags('zp', 'list-sources');
appends('zp', 'add-ingress-zone remove-ingress-zone query-ingress-zone');
flags('zp', 'list-ingress-zones');
appends('zp', 'add-egress-zone remove-egress-zone query-egress-zone');
flags('zp', 'list-egress-zones');
appends(
  'zp',
  'add-rich-rule remove-rich-rule query-rich-rule add-service remove-service query-service add-port remove-port ' +
    'query-port add-protocol remove-protocol query-protocol add-source-port remove-source-port query-source-port',
);
flags(
  'zp',
  'add-forward remove-forward query-forward add-masquerade remove-masquerade query-masquerade',
);
appends('zp', 'add-icmp-block remove-icmp-block query-icmp-block');
flags('zp', 'add-icmp-block-inversion remove-icmp-block-inversion query-icmp-block-inversion');
appends('zp', 'add-forward-port remove-forward-port query-forward-port');
flags(
  'zp',
  'list-rich-rules list-services list-ports list-protocols list-icmp-blocks list-forward-ports ' +
    'list-source-ports list-all get-target',
);
ones('zp', 'set-target');
flags('zp', 'get-priority');
ones('zp', 'set-priority');
appends(null, 'option');
ones(null, 'type ipset');
flags('ipset', 'get-ipsets');
appends('ipset', 'add-entry remove-entry query-entry');
flags('ipset', 'get-entries');
appends('ipset', 'add-entries-from-file remove-entries-from-file');
ones(null, 'icmptype');
appends('icmptype', 'add-destination remove-destination query-destination');
flags('icmptype', 'get-destinations');
ones(null, 'service');
flags('service', 'get-ports get-source-ports get-protocols');
appends('service', 'add-module remove-module query-module');
flags('service', 'get-modules');
appends('service', 'add-helper remove-helper query-helper');
flags('service', 'get-service-helpers');
appends('service', 'add-include remove-include query-include');
flags('service', 'get-includes');
appends('service', 'set-destination');
flags('service', 'get-destination');
ones('service', 'set-description');
flags('service', 'get-description');
ones('service', 'set-short');
flags('service', 'get-short');
ones(null, 'helper family module');
flags('helper', 'get-helpers');
ones('helper', 'set-module');
flags('helper', 'get-module');
opt('helper', 'star', '--set-family');
flags('helper', 'get-family');
flags(null, 'direct');
for (const n of ['passthrough', 'add-passthrough', 'remove-passthrough', 'query-passthrough']) {
  opt('direct', 'rest', `--${n}`);
}
opt('direct', 'n1', '--get-passthroughs');
flags('direct', 'get-all-passthroughs');
for (const n of ['add-chain', 'remove-chain', 'query-chain']) opt('direct', 'n3', `--${n}`);
flags('direct', 'get-all-chains');
opt('direct', 'n2', '--get-chains');
opt('direct', 'rest', '--add-rule');
opt('direct', 'rest', '--remove-rule');
opt('direct', 'n3', '--remove-rules');
opt('direct', 'rest', '--query-rule');
opt('direct', 'n3', '--get-rules');
flags('direct', 'get-all-rules');

const BY_STRING = new Map<string, Opt>();
for (const o of OPTS) for (const s of o.strings) BY_STRING.set(s, o);
const LONGS = OPTS.flatMap((o) => o.strings.filter((s) => s.startsWith('--')));

type Value = boolean | string | string[] | null;
type Args = Record<string, Value>;

class Exit {
  constructor(readonly code: number) {}
}

/** argparse's error(): the usage line, then `firewall-cmd: error: ...`, exit 2. */
class ParseError {
  constructor(readonly message: string) {}
}

const isNegNumber = (s: string) => /^-\d+$|^-\d*\.\d+$/.test(s);
const looksLikeOpt = (s: string) => s.startsWith('-') && s !== '-' && !isNegNumber(s);
const displayName = (o: Opt) => o.strings.join('/');

/** argparse._parse_optional() with allow_abbrev: exact, then a unique prefix of a long option. */
function findOpt(arg: string): { o: Opt; value?: string } | 'unknown' {
  const eq = arg.indexOf('=');
  const name = eq >= 0 ? arg.slice(0, eq) : arg;
  const value = eq >= 0 ? arg.slice(eq + 1) : undefined;
  const exact = BY_STRING.get(arg) ?? BY_STRING.get(name);
  if (BY_STRING.has(arg)) return { o: BY_STRING.get(arg)! };
  if (exact) return { o: exact, value };
  if (name.startsWith('--')) {
    const matches = LONGS.filter((l) => l.startsWith(name));
    if (matches.length > 1) {
      throw new ParseError(`ambiguous option: ${name} could match ${matches.join(', ')}`);
    }
    if (matches.length === 1) return { o: BY_STRING.get(matches[0]!)!, value };
  } else if (/^-[a-zA-Z]./.test(arg)) {
    const o = BY_STRING.get(arg.slice(0, 2));
    if (o && o.kind === 'flag') return 'unknown';
  }
  return 'unknown';
}

/** The `<args>` of --add-rule and --passthrough are joined into one so argparse leaves them. */
function joinRest(args: string[]): string[] {
  const at = (name: string, extra: number) => {
    const i = args.indexOf(name);
    return i >= 0 ? i + extra : -1;
  };
  let i = -1;
  for (const [n, extra] of [
    ['--passthrough', 1],
    ['--add-passthrough', 1],
    ['--remove-passthrough', 1],
    ['--query-passthrough', 1],
    ['--add-rule', 4],
    ['--remove-rule', 4],
    ['--query-rule', 4],
  ] as const) {
    i = at(n, extra);
    if (i > -1) break;
  }
  if (i > -1 && i < args.length - 1)
    return [
      ...args.slice(0, i + 1),
      args
        .slice(i + 1)
        .map(shQuote)
        .join(' '),
    ];
  return args;
}

function parseArgs(argv: string[]): Args {
  const a: Args = {};
  for (const o of OPTS) a[o.dest] = o.kind === 'flag' ? false : null;
  a.zone = '';
  a.policy = '';
  a.name = '';
  a.timeout = '0';
  const args = joinRest(argv);
  const unknown: string[] = [];
  const seen = new Map<string, Opt>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!looksLikeOpt(arg)) {
      unknown.push(arg);
      continue;
    }
    const found = findOpt(arg);
    if (found === 'unknown') {
      unknown.push(arg);
      continue;
    }
    const { o } = found;
    let { value } = found;
    const take = (n: number): string[] => {
      const vals: string[] = [];
      if (value !== undefined) {
        vals.push(value);
        value = undefined;
      }
      while (vals.length < n && i + 1 < args.length && !looksLikeOpt(args[i + 1]!))
        vals.push(args[++i]!);
      if (vals.length < n) {
        throw new ParseError(
          `argument ${displayName(o)}: expected ${n === 1 ? 'one argument' : `${n} arguments`}`,
        );
      }
      return vals;
    };
    let v: Value;
    switch (o.kind) {
      case 'flag':
        if (value !== undefined)
          throw new ParseError(`argument ${displayName(o)}: ignored explicit argument '${value}'`);
        v = true;
        break;
      case 'one':
        v = take(1)[0]!;
        break;
      case 'append':
        v = [...((a[o.dest] as string[] | null) ?? []), take(1)[0]!];
        break;
      case 'n1':
      case 'n2':
      case 'n3':
        v = take(Number(o.kind[1]));
        break;
      case 'rest':
        v = value !== undefined ? [value, ...args.slice(i + 1)] : args.slice(i + 1);
        i = args.length;
        break;
      case 'star': {
        const vals: string[] = value !== undefined ? [value] : [];
        while (i + 1 < args.length && !looksLikeOpt(args[i + 1]!)) vals.push(args[++i]!);
        v = vals;
        break;
      }
    }
    if (o.group) {
      const other = seen.get(o.group);
      if (other && other !== o) {
        throw new ParseError(
          `argument ${displayName(o)}: not allowed with argument ${displayName(other)}`,
        );
      }
      seen.set(o.group, o);
    }
    a[o.dest] = v;
  }
  if (unknown.length) throw new ParseError(`unrecognized arguments: ${unknown.join(' ')}`);
  return a;
}

// --- output, as FirewallCommand prints it ---

class Printer {
  constructor(
    private c: Call,
    public quiet: boolean,
  ) {}
  msg(m: string): void {
    if (!this.quiet) this.c.out(m + '\n');
  }
  warn(m: string): void {
    if (!this.quiet) this.c.err(m + '\n');
  }
  exit(m: string, code = 0): never {
    if (code > 1) this.warn(m);
    else this.msg(m);
    throw new Exit(code);
  }
  fail(m: string): never {
    return this.exit(m, 2);
  }
  /** The exception handler: a warning goes on, an error ends the command. */
  handle(e: unknown): void {
    if (!(e instanceof FwError)) throw e;
    if (e.soft) this.warn(`Warning: ${e.message}`);
    else this.exit(`Error: ${e.message}`, e.exit);
  }
  run<T>(fn: () => T): T | undefined {
    try {
      return fn();
    } catch (e) {
      this.handle(e);
      return undefined;
    }
  }
  query(v: boolean): never {
    return v ? this.exit('yes') : this.exit('no', 1);
  }
}

/** cmd.parse_port() */
function parsePort(value: string): Port {
  const parts = value.split('/');
  if (parts.length !== 2) {
    throw new FwError(
      'INVALID_PORT',
      'bad port (most likely missing protocol), correct syntax is portid[-portid]/protocol',
    );
  }
  const [port, proto] = parts as [string, string];
  if (!checkPort(port)) throw new FwError('INVALID_PORT', port);
  if (!['tcp', 'udp', 'sctp', 'dccp'].includes(proto)) {
    throw new FwError('INVALID_PROTOCOL', `'${proto}' not in {'tcp'|'udp'|'sctp'|'dccp'}`);
  }
  return [port, proto];
}

/** cmd.parse_forward_port() */
function parseForwardPort(value: string): ForwardPort {
  const found: Record<string, string> = {};
  let i = 0;
  while (value.slice(i).includes('=')) {
    const o = value.slice(i).split('=', 1)[0]!;
    i += o.length + 1;
    const val = value.slice(i).includes('=') ? value.slice(i).split(':', 1)[0]! : value.slice(i);
    i += val.length + 1;
    if (!['port', 'proto', 'toport', 'toaddr'].includes(o)) {
      throw new FwError('INVALID_FORWARD', `invalid forward port arg '${o}'`);
    }
    found[o] = val;
  }
  if (!found.port) throw new FwError('INVALID_FORWARD', 'missing port');
  if (!found.proto) throw new FwError('INVALID_FORWARD', 'missing protocol');
  if (!(found.toport || found.toaddr)) throw new FwError('INVALID_FORWARD', 'missing destination');
  if (!checkPort(found.port)) throw new FwError('INVALID_PORT', found.port);
  if (!['tcp', 'udp', 'sctp', 'dccp'].includes(found.proto)) {
    throw new FwError('INVALID_PROTOCOL', `'${found.proto}' not in {'tcp'|'udp'|'sctp'|'dccp'}`);
  }
  if (found.toport && !checkPort(found.toport)) throw new FwError('INVALID_PORT', found.toport);
  return [found.port, found.proto, found.toport ?? '', found.toaddr ?? ''];
}

function checkIpv(value: string, list = ['ipv4', 'ipv6', 'eb']): string {
  if (!list.includes(value)) {
    throw new FwError(
      'INVALID_IPV',
      `invalid argument: ${value} (choose from '${list.join("', '")}')`,
    );
  }
  return value;
}

/** __cmd_sequence(): each item parsed, then acted on; how many failed sets the exit code. */
function sequence<T>(
  p: Printer,
  items: string[],
  parse: ((s: string) => T) | null,
  act: (v: T) => void,
): void {
  let errors = 0;
  const codes: number[] = [];
  const parsed: T[] = [];
  for (const item of items) {
    try {
      parsed.push(parse ? parse(item) : (item as unknown as T));
    } catch (e) {
      if (!(e instanceof FwError)) throw e;
      if (items.length > 1) p.warn(`Warning: ${e.message}`);
      else p.exit(`Error: ${e.message}`, e.exit);
      if (!codes.includes(e.exit)) codes.push(e.exit);
      errors++;
    }
  }
  for (const v of parsed) {
    try {
      act(v);
    } catch (e) {
      if (!(e instanceof FwError)) throw e;
      const code = e.soft ? 0 : e.exit;
      if (items.length > 1) p.warn(`Warning: ${e.message}`);
      else if (code === 0) {
        p.warn(`Warning: ${e.message}`);
        return;
      } else p.exit(`Error: ${e.message}`, code);
      if (!codes.includes(code)) codes.push(code);
      errors++;
    }
  }
  if (items.length > errors || codes.includes(0) || !codes.length) return;
  throw new Exit(codes.length === 1 ? codes[0]! : CODES.UNKNOWN_ERROR);
}

/** __query_sequence() */
function querySeq<T>(
  p: Printer,
  items: string[],
  parse: ((s: string) => T) | null,
  query: (v: T) => boolean,
  show: (item: string) => string,
): never {
  const parsed: [string, T][] = [];
  for (const item of items) {
    try {
      parsed.push([item, parse ? parse(item) : (item as unknown as T)]);
    } catch (e) {
      if (!(e instanceof FwError)) throw e;
      if (items.length > 1) p.warn(`Warning: ${e.message}`);
      else p.exit(`Error: ${e.message}`, e.exit);
    }
  }
  for (const [item, v] of parsed) {
    let res = false;
    try {
      res = query(v);
    } catch (e) {
      if (!(e instanceof FwError)) throw e;
      if (items.length > 1) {
        p.warn(`Warning: ${e.message}`);
        continue;
      }
      p.exit(`Error: ${e.message}`, e.exit);
    }
    if (items.length > 1) p.msg(`${show(item)}: ${res ? 'yes' : 'no'}`);
    else p.query(res);
  }
  throw new Exit(0);
}

/** print_zone_policy_info() */
function printInfo(
  p: Printer,
  name: string,
  o: Zone | Policy,
  isPolicy: boolean,
  opts: { defaultZone?: string; extra?: string[]; verbose?: boolean } = {},
): void {
  const attrs: string[] = [];
  if (opts.defaultZone !== undefined && name === opts.defaultZone) attrs.push('default');
  const z = o as Zone;
  const pol = o as Policy;
  const interfaces = isPolicy ? [] : [...new Set([...z.interfaces, ...(opts.extra ?? [])])].sort();
  if (
    (!isPolicy && (interfaces.length || z.sources.length)) ||
    (isPolicy && pol.ingress.length && pol.egress.length)
  ) {
    attrs.push('active');
  }
  p.msg(attrs.length ? `${name} (${attrs.join(', ')})` : name);
  if (opts.verbose) {
    p.msg(`  summary: ${o.short}`);
    p.msg(`  description: ${o.description}`);
  }
  if (isPolicy) p.msg(`  priority: ${pol.priority}`);
  p.msg(`  target: ${o.target}`);
  if (!isPolicy) p.msg(`  icmp-block-inversion: ${z.icmpBlockInversion ? 'yes' : 'no'}`);
  if (isPolicy) {
    p.msg(`  ingress-zones: ${pol.ingress.join(' ')}`);
    p.msg(`  egress-zones: ${pol.egress.join(' ')}`);
  } else {
    p.msg(`  interfaces: ${interfaces.join(' ')}`);
    p.msg(`  sources: ${z.sources.join(' ')}`);
  }
  p.msg(`  services: ${[...o.services].sort().join(' ')}`);
  p.msg(`  ports: ${o.ports.map(([a, b]) => `${a}/${b}`).join(' ')}`);
  p.msg(`  protocols: ${[...o.protocols].sort().join(' ')}`);
  if (!isPolicy) p.msg(`  forward: ${z.forward ? 'yes' : 'no'}`);
  p.msg(`  masquerade: ${o.masquerade ? 'yes' : 'no'}`);
  const fwd = o.forwardPorts.map(([a, b, c, d]) => `port=${a}:proto=${b}:toport=${c}:toaddr=${d}`);
  p.msg(`  forward-ports: ${fwd.length ? '\n\t' : ''}${fwd.join('\n\t')}`);
  p.msg(`  source-ports: ${o.sourcePorts.map(([a, b]) => `${a}/${b}`).join(' ')}`);
  p.msg(`  icmp-blocks: ${o.icmpBlocks.join(' ')}`);
  const prio = (r: string) => {
    const m = /priority="?(-?\d+)/.exec(r);
    return m ? Number(m[1]) : 0;
  };
  const rules = [...o.rules].sort((a, b) => prio(a) - prio(b));
  p.msg(`  rich rules: ${rules.length ? '\n\t' : ''}${rules.join('\n\t')}`);
}

function printService(p: Printer, name: string, verbose: boolean): void {
  const s = SERVICES[name];
  if (!s) throw new FwError('INVALID_SERVICE', name);
  p.msg(name);
  if (verbose) {
    p.msg(`  summary: ${name}`);
    p.msg('  description: ');
  }
  p.msg(`  ports: ${(s.ports ?? []).join(' ')}`);
  p.msg(`  protocols: ${(s.protocols ?? []).join(' ')}`);
  p.msg(`  source-ports: ${(s.sourcePorts ?? []).join(' ')}`);
  p.msg(`  modules: ${(s.modules ?? []).join(' ')}`);
  p.msg(
    `  destination: ${Object.entries(s.destination ?? {})
      .map(([k, v]) => `${k}:${v}`)
      .join(' ')}`,
  );
  p.msg(`  includes: ${[...(s.includes ?? [])].sort().join(' ')}`);
  p.msg(`  helpers: ${[...(s.helpers ?? [])].sort().join(' ')}`);
}

const sortPorts = (ports: Port[]) =>
  [...ports].sort((x, y) => {
    if (x[1] !== y[1]) return x[1] < y[1] ? -1 : 1;
    const a = portRange(x[0]);
    const b = portRange(y[0]);
    return (Array.isArray(a) ? a[0] : 0) - (Array.isArray(b) ? b[0] : 0);
  });

const id = (s: string): string => s;

const has = (a: Args, k: string) => {
  const v = a[k];
  return Array.isArray(v) ? v.length > 0 : Boolean(v);
};

/** The ops a user who isn't root may do: polkit's org.fedoraproject.FirewallD1.info. */
const INFO_OK = [
  'get_active_zones',
  'get_default_zone',
  'get_zones',
  'get_services',
  'get_policies',
  'get_active_policies',
  'get_icmptypes',
  'get_zone_of_interface',
  'get_zone_of_source',
];

const ms = (c: Call) => (c.s.playground.start + c.s.playground.clock) * 1000;

/** Lab notes for the mistakes the lessons expect, by what firewall-cmd printed. */
function notes(c: Call, code: number, printed: string): void {
  if (code === CODES.NOT_AUTHORIZED) {
    c.note("firewalld's settings need root: put sudo in front of firewall-cmd.");
  } else if (code === CODES.NOT_RUNNING && c.s.host.fs.files['/usr/bin/firewall-cmd']) {
    c.note(
      'firewalld is installed but not running. Start it, and at every boot: sudo systemctl enable --now firewalld',
    );
  } else if (printed.includes('INVALID_PORT: bad port (most likely missing protocol)')) {
    c.note('firewall-cmd wants the protocol with the port: 27017/tcp.');
  } else if (printed.includes('dictionary changed size during iteration')) {
    c.note(
      'This is a bug in firewalld 1.3.4: a reload while a --timeout rule is waiting fails and leaves firewalld without its zones, dropping new connections. Run sudo firewall-cmd --reload again, or sudo systemctl restart firewalld.',
    );
  } else if (
    /INVALID_ZONE: (\S+)$/m.test(printed) &&
    !/INVALID_ZONE: (block|dmz|drop|external|home|internal|nm-shared|public|trusted|work)$/m.test(
      printed,
    )
  ) {
    c.note('No zone has that name. sudo firewall-cmd --get-zones lists them.');
  }
}

export const firewallCmd: Cmd = (c) => {
  let printed = '';
  const watched: Call = {
    ...c,
    out: (t) => {
      printed += t;
      c.out(t);
    },
    err: (t) => {
      printed += t;
      c.err(t);
    },
  };
  const p = new Printer(watched, false);
  try {
    main(watched, p);
    return 0;
  } catch (e) {
    if (e instanceof Exit) {
      notes(c, e.code, printed);
      return e.code;
    }
    if (e instanceof ParseError) {
      c.err(USAGE_LINE + `firewall-cmd: error: ${e.message}\n`);
      return 2;
    }
    throw e;
  }
};

function main(c: Call, p: Printer): void {
  const a = parseArgs(c.argv.slice(1));
  const h = (...ks: string[]) => ks.some((k) => has(a, k));
  const sv = c.s.host as Server;
  const d: Ctx = { sv, t: ms(c), now: c.s.playground.clock };

  const any = (s: string) => h(...s.split(' '));
  const optStandalone = any(
    'help version state reload complete_reload runtime_to_permanent reset_to_defaults panic_on panic_off query_panic lockdown_on lockdown_off query_lockdown get_default_zone set_default_zone get_active_zones get_ipset_types get_log_denied set_log_denied get_automatic_helpers set_automatic_helpers check_config get_active_policies',
  );
  const optDesc = any('set_description get_description set_short get_short');
  const optLockdown = OPTS.filter((o) => o.group === 'lockdown').some((o) => has(a, o.dest));
  const optConfig =
    any(
      'get_zones get_services get_icmptypes list_all_zones get_zone_of_interface get_zone_of_source info_zone info_icmptype info_service info_ipset info_policy get_ipsets info_helper get_helpers get_policies list_all_policies',
    ) || optLockdown;
  const optAdapt = any(
    'add_service remove_service query_service add_port remove_port query_port add_protocol remove_protocol query_protocol add_source_port remove_source_port query_source_port add_icmp_block remove_icmp_block query_icmp_block add_forward_port remove_forward_port query_forward_port add_rich_rule remove_rich_rule query_rich_rule add_masquerade remove_masquerade query_masquerade list_services list_ports list_protocols list_source_ports list_icmp_blocks list_forward_ports list_rich_rules list_all get_target set_target',
  );
  const optZoneUnique = any(
    'add_icmp_block_inversion remove_icmp_block_inversion query_icmp_block_inversion add_forward remove_forward query_forward list_interfaces change_interface add_interface remove_interface query_interface list_sources change_source add_source remove_source query_source',
  );
  const optZoneOps = optZoneUnique || optAdapt;
  const optPolicyUnique = any(
    'list_ingress_zones add_ingress_zone remove_ingress_zone query_ingress_zone list_egress_zones add_egress_zone remove_egress_zone query_egress_zone set_priority get_priority',
  );
  const optPolicyOps = optPolicyUnique || optAdapt;
  const optZone = h('zone') || a.timeout !== '0' || optZoneOps || optDesc;
  const optPolicy = h('policy') || a.timeout !== '0' || optPolicyOps || optDesc;
  const optIpset =
    any(
      'add_entry remove_entry query_entry get_entries add_entries_from_file remove_entries_from_file',
    ) || optDesc;
  const optIcmptype =
    any('add_destination remove_destination query_destination get_destinations') || optDesc;
  const optService =
    any(
      'add_port remove_port query_port get_ports add_protocol remove_protocol query_protocol get_protocols add_source_port remove_source_port query_source_port get_source_ports add_module remove_module query_module get_modules set_destination remove_destination query_destination get_destinations add_include remove_include query_include get_includes add_helper remove_helper query_helper get_service_helpers',
    ) || optDesc;
  const optHelper =
    any('add_port remove_port query_port get_ports set_module get_module set_family get_family') ||
    optDesc;
  const optPermanent =
    h('permanent') ||
    optConfig ||
    h('zone') ||
    optZoneOps ||
    h('policy') ||
    optPolicyOps ||
    h('ipset') ||
    optIpset ||
    h('helper') ||
    optHelper;
  const optPermanentOnly =
    any(
      'new_icmptype delete_icmptype new_icmptype_from_file load_icmptype_defaults new_service delete_service new_service_from_file load_service_defaults new_zone delete_zone new_zone_from_file load_zone_defaults new_policy delete_policy new_policy_from_file load_policy_defaults new_ipset delete_ipset new_ipset_from_file load_ipset_defaults new_helper delete_helper new_helper_from_file load_helper_defaults path_zone path_icmptype path_service path_ipset path_helper path_policy',
    ) ||
    (h('icmptype') && optIcmptype) ||
    (h('service') && optService) ||
    (h('helper') && optHelper) ||
    optDesc;
  const optDirect = OPTS.filter((o) => o.group === 'direct').some((o) => has(a, o.dest));
  const optRequirePermanent = optPermanentOnly || any('get_target set_target');
  const optListGet = any(
    'help version list_all list_all_zones list_lockdown_whitelist_commands list_lockdown_whitelist_contexts list_lockdown_whitelist_uids list_lockdown_whitelist_users list_services list_ports list_protocols list_icmp_blocks list_forward_ports list_rich_rules list_interfaces list_sources get_default_zone get_active_zones get_zone_of_interface get_zone_of_source get_zones get_services get_icmptypes get_target info_zone info_icmptype info_service info_ipset get_ipsets get_entries info_helper get_helpers get_destinations get_description list_all_policies info_policy get_policies get_active_policies',
  );

  p.quiet = a.quiet === true;
  const usage = (m: string) => p.fail(USAGE_LINE + m);

  if (
    optStandalone &&
    (optZone || optPermanent || optDirect || optPermanentOnly || optIpset || optPolicy)
  ) {
    usage("Can't use stand-alone options with other options.");
  }
  if (optIpset && !optDesc && !h('ipset')) usage('No ipset specified.');
  if (optIcmptype && !h('icmptype') && !(optService && h('service')) && !optDesc)
    usage('No icmptype specified.');
  if (
    optHelper &&
    !h('helper') &&
    !(optService && h('service')) &&
    !optZone &&
    !optDesc &&
    !optPolicy
  ) {
    usage('No helper specified.');
  }
  if ((h('direct') && !optDirect) || (optDirect && !h('direct')))
    usage("Wrong usage of 'direct' options.");
  if (h('zone') && h('direct')) usage('--zone is an invalid option with --direct');
  if (
    h('name') &&
    !any(
      'new_zone_from_file new_service_from_file new_ipset_from_file new_icmptype_from_file new_helper_from_file new_policy_from_file',
    )
  ) {
    usage("Wrong usage of '--name' option.");
  }
  if (optRequirePermanent && !h('permanent')) usage('Option can be used only with --permanent.');
  if (optConfig && (optZone || optPolicy)) {
    usage('Wrong usage of --get-zones | --get-services | --get-icmptypes | --get-policies.');
  }
  let timeout = 0;
  if (a.timeout !== '0') {
    const t = a.timeout as string;
    const wrong = () => usage(`'${t}' is wrong timeout value. Use for example '2m' or '1h'`);
    let unit = 's';
    let value = 0;
    if (t.length < 1) wrong();
    else if (/^\d+$/.test(t)) value = Number(t);
    else if (t.length > 1 && /^\d+$/.test(t.slice(0, -1))) {
      value = Number(t.slice(0, -1));
      unit = t.slice(-1).toLowerCase();
    } else wrong();
    if (unit === 's') timeout = value;
    else if (unit === 'm') timeout = value * 60;
    else if (unit === 'h') timeout = value * 3600;
    else wrong();
  }
  if (
    timeout &&
    !any(
      'add_service add_port add_protocol add_icmp_block add_forward_port add_source_port add_forward add_ingress_zone add_egress_zone add_masquerade add_rich_rule',
    )
  ) {
    usage('Wrong --timeout usage');
  }
  if (h('permanent')) {
    if (timeout) usage("Can't specify timeout for permanent action.");
    if (!(optConfig && !h('zone')) && !optPermanent) usage('Wrong --permanent usage.');
  }
  if (p.quiet && optListGet) {
    p.quiet = false;
    p.fail("-q/--quiet can't be used with this option(s)");
  }
  if (h('zone') && h('policy')) usage("Can't use --zone with --policy.");
  if (h('policy') && optZoneUnique) usage("Can't use --policy with zone only options.");
  if (h('zone') && optPolicyUnique) usage("Can't use --zone with policy only options.");
  if (!h('policy') && optPolicyUnique) usage('Must use --policy with policy only options.');
  if (a.help) {
    c.out(USAGE);
    throw new Exit(0);
  }

  // FirewallClient(): firewall-cmd only works while firewalld runs.
  const rt = runtime(sv, d.now);
  const root = c.user === 'root';
  const anyOp =
    optStandalone ||
    optIpset ||
    optIcmptype ||
    optService ||
    optHelper ||
    optConfig ||
    optZoneOps ||
    optPolicy ||
    optDirect ||
    optPermanentOnly;
  if (!anyOp) {
    if (rt && !root) notAuthorized(p);
    const state = rt ? 'State: running\n\n' : 'State: not running\n\n';
    p.fail(state + 'No options specified\n' + USAGE_LINE.slice(0, -1));
  }
  if (!rt) {
    if (a.state) p.exit('not running', CODES.NOT_RUNNING);
    p.exit('FirewallD is not running', CODES.NOT_RUNNING);
  }
  if (!root && !(INFO_OK.some((k) => has(a, k)) && !h('permanent'))) notAuthorized(p);
  const notSimulated = (what: string) => {
    c.info(`(the lab doesn't act out firewalld's ${what} yet)`);
    throw new Exit(1);
  };
  if (
    optIpset ||
    h('ipset') ||
    any(
      'get_ipsets info_ipset new_ipset new_ipset_from_file delete_ipset load_ipset_defaults path_ipset get_ipset_types',
    )
  ) {
    if (a.get_ipsets) p.exit('');
    notSimulated('ipsets');
  }
  if (optLockdown || any('lockdown_on lockdown_off query_lockdown')) {
    if (a.list_lockdown_whitelist_commands) p.exit('/usr/bin/python3 -s /usr/bin/firewall-config');
    if (a.query_lockdown) p.query(false);
    notSimulated('lockdown mode');
  }
  if (
    (h('service') && optService) ||
    any('new_service new_service_from_file delete_service load_service_defaults path_service')
  ) {
    notSimulated('service definitions');
  }
  if (
    (h('icmptype') && optIcmptype) ||
    any(
      'new_icmptype new_icmptype_from_file delete_icmptype load_icmptype_defaults path_icmptype info_icmptype',
    )
  ) {
    notSimulated('ICMP type definitions');
  }
  if (
    (h('helper') && optHelper) ||
    any(
      'new_helper new_helper_from_file delete_helper load_helper_defaults path_helper info_helper get_automatic_helpers set_automatic_helpers',
    )
  ) {
    notSimulated('helpers');
  }
  if (any('new_zone_from_file new_policy_from_file')) notSimulated('zone and policy files');

  const zone = a.zone as string;
  if (optZoneOps && !zone && !h('policy')) {
    const active = activeZones(rt);
    if (active.length && !active.includes(rt.defaultZone)) {
      p.msg(
        `You're performing an operation over default zone ('${rt.defaultZone}'),\n` +
          `but your connections/interfaces are in zone '${active.join(',')}' (see --get-active-zones)\n` +
          `You most likely need to use --zone=${active[0]} option.\n`,
      );
    }
  }

  const list = (k: string) => (a[k] as string[] | null) ?? [];

  if (a.permanent) permanent(c, p, a, d, rt, zone);
  else if (a.version) p.exit(VERSION);
  else if (a.state) p.exit('running');
  else if (a.get_log_denied) p.exit(rt.logDenied);
  else if (a.set_log_denied) p.run(() => setLogDenied(d, a.set_log_denied as string));
  else if (a.reload || a.complete_reload) {
    c.s.playground.clock += 1;
    p.run(() => reload(d));
  } else if (a.runtime_to_permanent) p.run(() => runtimeToPermanent(d));
  else if (a.reset_to_defaults) p.run(() => resetToDefaults(d));
  else if (a.check_config) {
    /* the lab's files are always the ones firewalld wrote */
  } else if (a.direct) direct(c, p, a, d, false);
  else if (a.get_default_zone) p.exit(rt.defaultZone);
  else if (a.set_default_zone) p.run(() => setDefaultZone(d, a.set_default_zone as string));
  else if (a.get_zones) p.exit(rt.broken ? '' : Object.keys(rt.zones).sort().join(' '));
  else if (a.get_active_zones) {
    for (const n of activeZones(rt)) {
      p.msg(n);
      const z = rt.zones[n]!;
      if (z.interfaces.length) p.msg(`  interfaces: ${z.interfaces.join(' ')}`);
      if (z.sources.length) p.msg(`  sources: ${z.sources.join(' ')}`);
    }
    throw new Exit(0);
  } else if (a.get_policies) p.exit(rt.broken ? '' : Object.keys(rt.policies).sort().join(' '));
  else if (a.get_active_policies) {
    for (const n of activePolicies(rt)) {
      p.msg(n);
      p.msg(`  ingress-zones: ${rt.policies[n]!.ingress.join(' ')}`);
      p.msg(`  egress-zones: ${rt.policies[n]!.egress.join(' ')}`);
    }
    throw new Exit(0);
  } else if (a.get_services) p.exit(Object.keys(SERVICES).sort().join(' '));
  else if (a.get_icmptypes) p.exit(ICMPTYPES.join(' '));
  else if (a.get_helpers) p.exit(HELPERS.join(' '));
  else if (a.panic_on || a.panic_off) {
    const before = rt.panic;
    p.run(() => setPanic(d, a.panic_on === true));
    if (a.panic_on && !before) {
      p.msg('success');
      c.info(
        "(panic mode drops every packet, this SSH session's too: on a real server your terminal would freeze here. The lab keeps your session so you can type firewall-cmd --panic-off.)",
      );
      throw new Exit(0);
    }
  } else if (a.query_panic) p.query(rt.panic);
  else if (a.list_interfaces)
    p.exit(p.run(() => rt.zones[checkZoneName(d, zone)]!.interfaces.join(' ')) ?? '');
  else if (a.get_zone_of_interface)
    zoneOf(p, list('get_zone_of_interface'), (i) =>
      rt.broken ? undefined : zoneOfInterface(rt.zones, i),
    );
  else if (a.add_interface) {
    sequence(p, list('add_interface'), id, (v) => rtAdd(d, 'zone', zone, { k: 'interface', v }));
  } else if (a.change_interface) {
    sequence(p, list('change_interface'), id, (v) => rtChange(d, zone, { k: 'interface', v }));
  } else if (a.remove_interface) {
    sequence(p, list('remove_interface'), id, (v) =>
      rtRemove(d, 'zone', zone, { k: 'interface', v }),
    );
  } else if (a.query_interface) {
    querySeq(
      p,
      list('query_interface'),
      id,
      (v) => rtQuery(d, 'zone', zone, { k: 'interface', v }),
      (i) => `'${i}'`,
    );
  } else if (a.list_sources)
    p.exit(p.run(() => rt.zones[checkZoneName(d, zone)]!.sources.join(' ')) ?? '');
  else if (a.get_zone_of_source) {
    zoneOf(p, list('get_zone_of_source'), (s) =>
      rt.broken ? undefined : Object.keys(rt.zones).find((n) => rt.zones[n]!.sources.includes(s)),
    );
  } else if (a.add_source)
    sequence(p, list('add_source'), id, (v) => rtAdd(d, 'zone', zone, { k: 'source', v }));
  else if (a.change_source)
    sequence(p, list('change_source'), id, (v) => rtChange(d, zone, { k: 'source', v }));
  else if (a.remove_source)
    sequence(p, list('remove_source'), id, (v) => rtRemove(d, 'zone', zone, { k: 'source', v }));
  else if (a.query_source) {
    querySeq(
      p,
      list('query_source'),
      id,
      (v) => rtQuery(d, 'zone', zone, { k: 'source', v }),
      (i) => `'${i}'`,
    );
  } else if (a.list_all_zones) {
    for (const n of Object.keys(rt.zones).sort()) {
      printInfo(p, n, rt.zones[n]!, false, { verbose: a.verbose === true });
      p.msg('');
    }
    throw new Exit(0);
  } else if (a.list_all_policies) {
    for (const n of Object.keys(rt.policies).sort()) {
      printInfo(p, n, rt.policies[n]!, true, { verbose: a.verbose === true });
      p.msg('');
    }
    throw new Exit(0);
  } else if (a.info_zone) {
    const n = a.info_zone as string;
    const z = p.run(() => call(d, () => rt.zones[checkZoneName(d, n)]!));
    if (z) printInfo(p, n, z, false, { verbose: a.verbose === true });
    throw new Exit(0);
  } else if (a.info_policy) {
    const n = a.info_policy as string;
    const pol = p.run(() => call(d, () => rt.policies[checkPolicyName(d, n)]!));
    if (pol) printInfo(p, n, pol, true, { verbose: a.verbose === true });
    throw new Exit(0);
  } else if (a.info_service) {
    p.run(() => call(d, () => printService(p, a.info_service as string, a.verbose === true)));
    throw new Exit(0);
  } else if (a.policy) zoneOrPolicy(c, p, a, d, rt, 'policy', a.policy as string, timeout, false);
  else zoneOrPolicy(c, p, a, d, rt, 'zone', zone, timeout, false);
  p.exit('success');
}

function notAuthorized(p: Printer): never {
  return p.exit(
    'Authorization failed.\n    Make sure polkit agent is running or run the application as superuser.',
    CODES.NOT_AUTHORIZED,
  );
}

function zoneOf(p: Printer, items: string[], find: (x: string) => string | undefined): never {
  for (const x of items) {
    const z = find(x);
    if (z) {
      if (items.length > 1) p.warn(`${x}: ${z}`);
      else p.exit(z);
    } else if (items.length > 1) p.warn(`${x}: no zone`);
    else p.fail('no zone');
  }
  throw new Exit(0);
}

/** The options zones and policies share, runtime or permanent. */
function zoneOrPolicy(
  c: Call,
  p: Printer,
  a: Args,
  d: Ctx,
  rt: FwRuntime,
  obj: 'zone' | 'policy',
  name: string,
  timeout: number,
  perm: boolean,
): void {
  const list = (k: string) => (a[k] as string[] | null) ?? [];
  const add = (el: El) => (perm ? pmAdd(d, obj, name, el) : rtAdd(d, obj, name, el, timeout));
  const remove = (el: El) => (perm ? pmRemove(d, obj, name, el) : rtRemove(d, obj, name, el));
  const query = (el: El) => (perm ? pmQuery(d, obj, name, el) : rtQuery(d, obj, name, el));
  const q = (s: string) => (perm ? s : `'${s}'`);
  const settings = (): Zone | Policy => {
    if (perm) return obj === 'zone' ? pmZone(d, name) : pmPolicy(d, name);
    return call(d, () =>
      obj === 'zone' ? rt.zones[checkZoneName(d, name)]! : rt.policies[checkPolicyName(d, name)]!,
    );
  };
  const get = <T>(fn: (o: Zone | Policy) => T): T => {
    const o = p.run(settings);
    if (o === undefined) throw new Exit(0);
    return fn(o);
  };
  const strs = (
    k: 'service' | 'protocol' | 'icmp-block' | 'rule' | 'ingress' | 'egress',
    key: string,
  ) => {
    if (a[`add_${key}`]) {
      sequence(p, list(`add_${key}`), id, (v) => add({ k, v }));
      return true;
    }
    if (a[`remove_${key}`]) {
      sequence(p, list(`remove_${key}`), id, (v) => remove({ k, v }));
      return true;
    }
    if (a[`query_${key}`])
      querySeq(
        p,
        list(`query_${key}`),
        id,
        (v) => query({ k, v }),
        (i) => q(i),
      );
    return false;
  };
  const portsOf = (k: 'port' | 'source-port', key: string) => {
    if (a[`add_${key}`]) {
      sequence(p, list(`add_${key}`), parsePort, (v) => add({ k, v }));
      return true;
    }
    if (a[`remove_${key}`]) {
      sequence(p, list(`remove_${key}`), parsePort, (v) => remove({ k, v }));
      return true;
    }
    if (a[`query_${key}`]) {
      querySeq(
        p,
        list(`query_${key}`),
        parsePort,
        (v) => query({ k, v }),
        (i) => q(i.replace('/', '/')),
      );
    }
    return false;
  };
  const flag = (k: 'masquerade' | 'forward' | 'icmp-block-inversion', key: string) => {
    if (a[`add_${key}`]) {
      p.run(() => add({ k }));
      return true;
    }
    if (a[`remove_${key}`]) {
      p.run(() => remove({ k }));
      return true;
    }
    if (a[`query_${key}`]) p.query(p.run(() => query({ k })) ?? false);
    return false;
  };

  if (obj === 'policy') {
    if (a.list_ingress_zones) p.exit(get((o) => (o as Policy).ingress.join(' ')));
    if (a.list_egress_zones) p.exit(get((o) => (o as Policy).egress.join(' ')));
    if (strs('ingress', 'ingress_zone') || strs('egress', 'egress_zone')) return;
    if (a.get_priority) p.exit(String(get((o) => (o as Policy).priority)));
    if (a.set_priority !== null) {
      const v = a.set_priority as string;
      if (!/^\s*[-+]?\d+\s*$/.test(v))
        p.exit(`Error: invalid literal for int() with base 10: '${v}'`, CODES.UNKNOWN_ERROR);
      p.run(() => pmSetPriority(d, name, Number(v)));
      return;
    }
  }
  if (a.list_rich_rules) p.exit(get((o) => o.rules.join('\n')));
  if (strs('rule', 'rich_rule')) return;
  if (a.list_services) p.exit(get((o) => [...o.services].sort().join(' ')));
  if (strs('service', 'service')) return;
  if (a.list_ports)
    p.exit(
      get((o) =>
        sortPorts(o.ports)
          .map(([x, y]) => `${x}/${y}`)
          .join(' '),
      ),
    );
  if (portsOf('port', 'port')) return;
  if (a.list_protocols) p.exit(get((o) => [...o.protocols].sort().join(' ')));
  if (strs('protocol', 'protocol')) return;
  if (a.list_source_ports)
    p.exit(
      get((o) =>
        sortPorts(o.sourcePorts)
          .map(([x, y]) => `${x}/${y}`)
          .join(' '),
      ),
    );
  if (portsOf('source-port', 'source_port')) return;
  if (obj === 'zone' && flag('forward', 'forward')) return;
  if (flag('masquerade', 'masquerade')) return;
  if (a.list_forward_ports) {
    p.exit(
      get((o) =>
        o.forwardPorts
          .map(([w, x, y, z]) => `port=${w}:proto=${x}:toport=${y}:toaddr=${z}`)
          .join('\n'),
      ),
    );
  }
  if (a.add_forward_port) {
    sequence(p, list('add_forward_port'), parseForwardPort, (v) => add({ k: 'forward-port', v }));
    return;
  }
  if (a.remove_forward_port) {
    sequence(p, list('remove_forward_port'), parseForwardPort, (v) =>
      remove({ k: 'forward-port', v }),
    );
    return;
  }
  if (a.query_forward_port) {
    querySeq(
      p,
      list('query_forward_port'),
      parseForwardPort,
      (v) => query({ k: 'forward-port', v }),
      (i) => q(i),
    );
  }
  if (a.list_icmp_blocks) p.exit(get((o) => o.icmpBlocks.join(' ')));
  if (strs('icmp-block', 'icmp_block')) return;
  if (obj === 'zone' && flag('icmp-block-inversion', 'icmp_block_inversion')) return;
  if (a.get_target) {
    p.exit(get((o) => (obj === 'zone' && o.target === '%%REJECT%%' ? 'REJECT' : o.target)));
  }
  if (a.set_target) {
    const t = a.set_target as string;
    p.run(() => pmSetTarget(d, obj, name, obj === 'zone' && t === 'REJECT' ? '%%REJECT%%' : t));
    return;
  }
  if (a.list_all) {
    if (obj === 'zone') {
      const z = name || rt.defaultZone;
      const extra = perm ? nmInterfaces(d.sv, z) : [];
      const o = p.run(() => (perm ? pmZone(d, z) : call(d, () => rt.zones[checkZoneName(d, z)]!)));
      if (o) printInfo(p, z, o, false, { extra, verbose: a.verbose === true });
    } else {
      const o = p.run(settings);
      if (o) printInfo(p, name, o, true, { verbose: a.verbose === true });
    }
    throw new Exit(0);
  }
  if (a.get_description || a.get_short || a.set_description || a.set_short) {
    c.info("(the lab doesn't change zone descriptions)");
    throw new Exit(1);
  }
}

/** NetworkManager's interfaces whose connection has this zone set. */
const nmInterfaces = (sv: Server, zone: string) =>
  Object.entries(sv.nmZones)
    .filter(([, z]) => z === zone)
    .map(([i]) => i);

/** try_set_zone_of_interface(): NetworkManager's interfaces get their zone from NM. */
function nmSetZone(p: Printer, d: Ctx, zone: string, iface: string): boolean {
  if (!(iface in d.sv.nmZones)) return false;
  if (d.sv.nmZones[iface] === zone) {
    p.warn(
      zone
        ? `The interface is under control of NetworkManager and already bound to '${zone}'`
        : 'The interface is under control of NetworkManager and already bound to the default zone',
    );
  }
  p.msg(
    zone
      ? `The interface is under control of NetworkManager, setting zone to '${zone}'.`
      : 'The interface is under control of NetworkManager, setting zone to default.',
  );
  d.sv.nmZones[iface] = zone;
  const rt = d.sv.firewalld;
  if (rt && !rt.broken) {
    const target = zone && rt.zones[zone] ? zone : rt.defaultZone;
    for (const z of Object.values(rt.zones)) z.interfaces = z.interfaces.filter((i) => i !== iface);
    rt.zones[target]!.interfaces.push(iface);
    rt.nmDefault = rt.nmDefault.filter((i) => i !== iface);
    if (!zone) rt.nmDefault.push(iface);
  }
  return true;
}

function permanent(c: Call, p: Printer, a: Args, d: Ctx, rt: FwRuntime, zoneArg: string): void {
  const list = (k: string) => (a[k] as string[] | null) ?? [];
  if (a.get_zones) p.exit(permZoneNames(d.sv).join(' '));
  if (a.new_zone) return void p.run(() => pmNewZone(d, a.new_zone as string));
  if (a.delete_zone) return void p.run(() => pmDelete(d, 'zone', a.delete_zone as string));
  if (a.load_zone_defaults)
    return void p.run(() => pmLoadDefaults(d, 'zone', a.load_zone_defaults as string));
  if (a.info_zone) {
    const n = a.info_zone as string;
    const z = p.run(() => pmZone(d, n));
    if (z) printInfo(p, n, z, false, { extra: nmInterfaces(d.sv, n), verbose: a.verbose === true });
    throw new Exit(0);
  }
  if (a.path_zone) {
    const n = a.path_zone as string;
    p.run(() => pmZone(d, n));
    p.exit(
      `/${`/etc/firewalld/zones/${n}.xml` in d.sv.fs.files ? 'etc/firewalld' : 'usr/lib/firewalld'}/zones/${n}.xml`,
    );
  }
  if (a.get_policies) p.exit(permPolicyNames(d.sv).join(' '));
  if (a.new_policy) return void p.run(() => pmNewPolicy(d, a.new_policy as string));
  if (a.delete_policy) return void p.run(() => pmDelete(d, 'policy', a.delete_policy as string));
  if (a.load_policy_defaults)
    return void p.run(() => pmLoadDefaults(d, 'policy', a.load_policy_defaults as string));
  if (a.info_policy) {
    const n = a.info_policy as string;
    const pol = p.run(() => pmPolicy(d, n));
    if (pol) printInfo(p, n, pol, true, { verbose: a.verbose === true });
    throw new Exit(0);
  }
  if (a.path_policy) {
    const n = a.path_policy as string;
    p.run(() => pmPolicy(d, n));
    p.exit(
      `/${`/etc/firewalld/policies/${n}.xml` in d.sv.fs.files ? 'etc/firewalld' : 'usr/lib/firewalld'}/policies/${n}.xml`,
    );
  }
  if (a.get_services) p.exit(Object.keys(SERVICES).sort().join(' '));
  if (a.info_service) {
    p.run(() => call(d, () => printService(p, a.info_service as string, a.verbose === true)));
    throw new Exit(0);
  }
  if (a.get_icmptypes) p.exit(ICMPTYPES.join(' '));
  if (a.get_helpers) p.exit(HELPERS.join(' '));
  if (a.direct) {
    direct(c, p, a, d, true);
    p.exit('success');
  }
  if (a.list_all_policies) {
    for (const n of permPolicyNames(d.sv)) {
      const pol = p.run(() => pmPolicy(d, n));
      if (pol) printInfo(p, n, pol, true, { verbose: a.verbose === true });
      p.msg('');
    }
    throw new Exit(0);
  }
  if (a.list_all_zones) {
    for (const n of permZoneNames(d.sv)) {
      const z = permZone(d.sv, n);
      if (z)
        printInfo(p, n, z, false, { extra: nmInterfaces(d.sv, n), verbose: a.verbose === true });
      p.msg('');
    }
    throw new Exit(0);
  }
  if (a.policy) {
    const n = a.policy as string;
    if (p.run(() => pmPolicy(d, n)) === undefined) throw new Exit(0);
    zoneOrPolicy(c, p, a, d, rt, 'policy', n, 0, true);
    p.exit('success');
  }
  const zone = zoneArg || rt.defaultZone;
  if (p.run(() => pmZone(d, zone)) === undefined) throw new Exit(0);
  if (a.list_interfaces) {
    const z = pmZone(d, zone);
    p.exit([...new Set([...nmInterfaces(d.sv, zone), ...z.interfaces])].sort().join(' '));
  }
  if (a.get_zone_of_interface) {
    zoneOf(p, list('get_zone_of_interface'), (i) => {
      const nm = d.sv.nmZones[i];
      if (nm) return nm;
      return permZoneNames(d.sv).find((n) => permZone(d.sv, n)?.interfaces.includes(i));
    });
  }
  if (a.change_interface) {
    for (const iface of list('change_interface')) {
      if (nmSetZone(p, d, zone, iface)) continue;
      const old = permZoneNames(d.sv).find((n) => permZone(d.sv, n)?.interfaces.includes(iface));
      if (old !== zone) {
        if (old) p.run(() => pmRemove(d, 'zone', old, { k: 'interface', v: iface }));
        p.run(() => pmAdd(d, 'zone', zone, { k: 'interface', v: iface }));
      }
    }
    p.exit('success');
  }
  if (a.add_interface) {
    const rest = list('add_interface').filter((i) => !nmSetZone(p, d, zoneArg, i));
    sequence(p, rest, id, (v) => pmAdd(d, 'zone', zone, { k: 'interface', v }));
    p.exit('success');
  }
  if (a.remove_interface) {
    const rest = list('remove_interface').filter((i) => !nmSetZone(p, d, '', i));
    sequence(p, rest, id, (v) => pmRemove(d, 'zone', zone, { k: 'interface', v }));
    p.exit('success');
  }
  if (a.query_interface) {
    querySeq(
      p,
      list('query_interface'),
      id,
      (v) => pmQuery(d, 'zone', zone, { k: 'interface', v }),
      (i) => `'${i}'`,
    );
  }
  if (a.list_sources) p.exit(pmZone(d, zone).sources.join(' '));
  if (a.get_zone_of_source) {
    zoneOf(p, list('get_zone_of_source'), (s) =>
      permZoneNames(d.sv).find((n) => permZone(d.sv, n)?.sources.includes(s)),
    );
  }
  if (a.change_source) {
    for (const src of list('change_source')) {
      const old = permZoneNames(d.sv).find((n) => permZone(d.sv, n)?.sources.includes(src));
      if (old !== zone) {
        if (old) p.run(() => pmRemove(d, 'zone', old, { k: 'source', v: src }));
        p.run(() => pmAdd(d, 'zone', zone, { k: 'source', v: src }));
      }
    }
    p.exit('success');
  }
  if (a.add_source) {
    sequence(p, list('add_source'), id, (v) => pmAdd(d, 'zone', zone, { k: 'source', v }));
    p.exit('success');
  }
  if (a.remove_source) {
    sequence(p, list('remove_source'), id, (v) => pmRemove(d, 'zone', zone, { k: 'source', v }));
    p.exit('success');
  }
  if (a.query_source) {
    querySeq(
      p,
      list('query_source'),
      id,
      (v) => pmQuery(d, 'zone', zone, { k: 'source', v }),
      (i) => `'${i}'`,
    );
  }
  zoneOrPolicy(c, p, a, d, rt, 'zone', zone, 0, true);
  p.exit('success');
}

const RULE_USAGE = (perm: boolean, verb: string, rest: string) =>
  `usage: --${perm ? 'permanent --' : ''}direct --${verb} { ipv4 | ipv6 | eb } ${rest}`;

function iptablesList(
  c: Call,
  rules: { ipv: string; table: string; chain: string; args: string[] }[],
  args: string[],
): boolean {
  // iptables -L [chain] [-n]: the direct rules in iptables-nft's filter table.
  const rest = args.filter((x) => x !== '-n' && x !== '--numeric');
  const numeric = rest.length !== args.length;
  if (!(rest[0] === '-L' || rest[0] === '--list' || rest[0] === '-nL') || rest.length > 2)
    return false;
  const chains = rest[1] ? [rest[1]] : ['INPUT', 'FORWARD', 'OUTPUT'];
  if (!chains.every((ch) => ['INPUT', 'FORWARD', 'OUTPUT'].includes(ch))) return false;
  const anywhere = numeric || rest[0] === '-nL' ? '0.0.0.0/0' : 'anywhere';
  const out: string[] = [];
  for (const chain of chains) {
    if (out.length) out.push('');
    out.push(`Chain ${chain} (policy ACCEPT)`);
    out.push(`${'target'.padEnd(10)} prot opt ${'source'.padEnd(20)} ${'destination'.padEnd(20)}`);
    for (const r of rules.filter(
      (x) => x.ipv === 'ipv4' && x.table === 'filter' && x.chain === chain,
    )) {
      const o = (n: string) => {
        const i = r.args.indexOf(n);
        return i >= 0 ? r.args[i + 1] : undefined;
      };
      const proto = o('-p') ?? 'all';
      const dport = o('--dport');
      const line =
        `${(o('-j') ?? '').padEnd(10)} ${proto.padEnd(4)} ${'--'.padEnd(3)} ` +
        `${(o('-s') ?? anywhere).padEnd(20)} ${(o('-d') ?? anywhere).padEnd(20)}` +
        (dport ? ` ${proto} dpt:${dport}` : '');
      out.push(line.replace(/\s+$/, (m) => (dport ? '' : m)));
    }
  }
  c.out(out.join('\n') + '\n\n');
  return true;
}

function direct(c: Call, p: Printer, a: Args, d: Ctx, perm: boolean): void {
  const rest = (k: string) => (a[k] as string[] | null) ?? [];
  const ruleArgs = (verb: string) => {
    const r = rest(verb.replace(/-/g, '_'));
    const fail = () => p.fail(RULE_USAGE(perm, verb, '<table> <chain> <priority> <args>'));
    if (r.length < 5) fail();
    if (!/^\s*[-+]?\d+\s*$/.test(r[3]!)) fail();
    const ipv = p.run(() => checkIpv(r[0]!));
    if (ipv === undefined) throw new Exit(0);
    return { ipv, table: r[1]!, chain: r[2]!, priority: Number(r[3]), args: splitArgs(r[4]!) };
  };
  const ipvOf = (v: string) => {
    const ipv = p.run(() => checkIpv(v));
    if (ipv === undefined) throw new Exit(0);
    return ipv;
  };
  const cfg = () => directOf(d, perm);
  if (a.passthrough) {
    const r = rest('passthrough');
    if (r.length < 2)
      p.fail(
        `usage: --${perm ? 'permanent --' : ''}direct --passthrough { ipv4 | ipv6 | eb } <args>`,
      );
    const ipv = ipvOf(r[0]!);
    if (perm) {
      p.run(() => directPassthrough(d, true, true, ipv, splitArgs(r[1]!)));
      return;
    }
    if (ipv === 'ipv4' && iptablesList(c, cfg().rules, splitArgs(r[1]!))) return;
    c.info(
      "(the lab only lists iptables-nft's filter chains through --passthrough: --passthrough ipv4 -L INPUT -n)",
    );
    throw new Exit(1);
  }
  if (a.add_passthrough || a.remove_passthrough) {
    const key = a.add_passthrough ? 'add-passthrough' : 'remove-passthrough';
    const r = rest(key.replace('-', '_'));
    if (r.length < 2)
      p.fail(`usage: --${perm ? 'permanent --' : ''}direct --${key} { ipv4 | ipv6 | eb } <args>`);
    const ipv = ipvOf(r[0]!);
    p.run(() => directPassthrough(d, perm, key === 'add-passthrough', ipv, splitArgs(r[1]!)));
    return;
  }
  if (a.query_passthrough) {
    const r = rest('query_passthrough');
    if (r.length < 2)
      p.fail(
        `usage: --${perm ? 'permanent --' : ''}direct --query-passthrough { ipv4 | ipv6 | eb } <args>`,
      );
    const ipv = ipvOf(r[0]!);
    const args = splitArgs(r[1]!);
    p.query(cfg().passthroughs.some(([i, x]) => i === ipv && x.join(' ') === args.join(' ')));
  }
  if (a.get_passthroughs) {
    const ipv = ipvOf(rest('get_passthroughs')[0]!);
    for (const [i, x] of cfg().passthroughs) if (i === ipv) p.msg(x.map(shQuote).join(' '));
    throw new Exit(0);
  }
  if (a.get_all_passthroughs) {
    for (const [i, x] of cfg().passthroughs) p.msg(`${i} ${x.map(shQuote).join(' ')}`);
    throw new Exit(0);
  }
  if (a.add_chain || a.remove_chain) {
    const r = rest(a.add_chain ? 'add_chain' : 'remove_chain');
    const ipv = ipvOf(r[0]!);
    p.run(() => directChain(d, perm, Boolean(a.add_chain), ipv, r[1]!, r[2]!));
    return;
  }
  if (a.query_chain) {
    const r = rest('query_chain');
    const ipv = ipvOf(r[0]!);
    p.query(cfg().chains.some((ch) => ch[0] === ipv && ch[1] === r[1] && ch[2] === r[2]));
  }
  if (a.get_chains) {
    const r = rest('get_chains');
    const ipv = ipvOf(r[0]!);
    p.exit(
      cfg()
        .chains.filter((ch) => ch[0] === ipv && ch[1] === r[1])
        .map((ch) => ch[2])
        .join(' '),
    );
  }
  if (a.get_all_chains) {
    for (const [i, t, ch] of cfg().chains) p.msg(`${i} ${t} ${ch}`);
    throw new Exit(0);
  }
  if (a.add_rule) {
    const r = ruleArgs('add-rule');
    p.run(() => directAddRule(d, perm, r));
    return;
  }
  if (a.remove_rule) {
    const r = ruleArgs('remove-rule');
    p.run(() => directRemoveRule(d, perm, r));
    return;
  }
  if (a.remove_rules) {
    const r = rest('remove_rules');
    if (r.length < 3) p.fail(RULE_USAGE(perm, 'remove-rules', '<table> <chain>'));
    const ipv = ipvOf(r[0]!);
    p.run(() => directRemoveRules(d, perm, ipv, r[1]!, r[2]!));
    return;
  }
  if (a.query_rule) {
    const r = ruleArgs('query-rule');
    p.query(
      cfg().rules.some(
        (x) =>
          x.ipv === r.ipv &&
          x.table === r.table &&
          x.chain === r.chain &&
          x.priority === r.priority &&
          x.args.join(' ') === r.args.join(' '),
      ),
    );
  }
  if (a.get_rules) {
    const r = rest('get_rules');
    const ipv = ipvOf(r[0]!);
    for (const x of cfg().rules.filter(
      (y) => y.ipv === ipv && y.table === r[1] && y.chain === r[2],
    )) {
      p.msg(`${x.priority} ${x.args.map(shQuote).join(' ')}`);
    }
    throw new Exit(0);
  }
  if (a.get_all_rules) {
    for (const x of cfg().rules)
      p.msg(`${x.ipv} ${x.table} ${x.chain} ${x.priority} ${x.args.map(shQuote).join(' ')}`);
    throw new Exit(0);
  }
}
