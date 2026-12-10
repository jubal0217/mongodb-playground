import { FwError } from './errors';
import { checkIp, checkIpMask, checkMac, checkPort, looksIp6 } from './ports';

/**
 * Rich rules, ported from firewalld 1.3.4 (firewall/core/rich.py): the same lexer, the same
 * checks in the same order and the same messages, and the same normal form that firewalld
 * stores and lists (`family="ipv4"` with quotes, elements in a fixed order).
 */

export interface RichSource {
  addr?: string;
  mac?: string;
  ipset?: string;
  invert: boolean;
}

export type RichElement =
  | { kind: 'service'; name: string }
  | { kind: 'port' | 'source-port'; port: string; protocol: string }
  | { kind: 'protocol'; value: string }
  | { kind: 'masquerade' }
  | { kind: 'icmp-block' | 'icmp-type'; name: string }
  | { kind: 'tcp-mss-clamp'; value?: string }
  | { kind: 'forward-port'; port: string; protocol: string; toPort: string; toAddr: string };

export type RichAction =
  | { kind: 'accept' | 'drop'; limit?: string }
  | { kind: 'reject'; type?: string; limit?: string }
  | { kind: 'mark'; set?: string; limit?: string };

export interface RichLog {
  kind: 'log' | 'nflog';
  prefix?: string;
  level?: string;
  group?: string;
  queueSize?: string;
  limit?: string;
}

export interface RichRule {
  priority: number;
  family: string | null;
  source: RichSource | null;
  destination: { addr?: string; ipset?: string; invert: boolean } | null;
  element: RichElement | null;
  log: RichLog | null;
  audit: { limit?: string } | null;
  action: RichAction | null;
}

export const REJECT_TYPES: Record<string, string[]> = {
  ipv4: [
    'icmp-host-prohibited',
    'host-prohib',
    'icmp-net-unreachable',
    'net-unreach',
    'icmp-host-unreachable',
    'host-unreach',
    'icmp-port-unreachable',
    'port-unreach',
    'icmp-proto-unreachable',
    'proto-unreach',
    'icmp-net-prohibited',
    'net-prohib',
    'tcp-reset',
    'tcp-rst',
    'icmp-admin-prohibited',
    'admin-prohib',
  ],
  ipv6: [
    'icmp6-adm-prohibited',
    'adm-prohibited',
    'icmp6-no-route',
    'no-route',
    'icmp6-addr-unreachable',
    'addr-unreach',
    'icmp6-port-unreachable',
    'port-unreach',
    'tcp-reset',
  ],
};

/** shlex.split() in POSIX mode, as functions.splitArgs() uses it. */
export function splitArgs(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inWord = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === "'") {
      const end = s.indexOf("'", i + 1);
      if (end < 0) throw new FwError('INVALID_RULE', 'No closing quotation');
      cur += s.slice(i + 1, end);
      i = end;
      inWord = true;
    } else if (ch === '"') {
      i++;
      for (; i < s.length && s[i] !== '"'; i++) {
        if (s[i] === '\\' && i + 1 < s.length && '\\"$`\n'.includes(s[i + 1]!)) i++;
        cur += s[i];
      }
      if (i >= s.length) throw new FwError('INVALID_RULE', 'No closing quotation');
      inWord = true;
    } else if (ch === '\\' && i + 1 < s.length) {
      cur += s[++i];
      inWord = true;
    } else if (/\s/.test(ch)) {
      if (inWord) out.push(cur);
      cur = '';
      inWord = false;
    } else {
      cur += ch;
      inWord = true;
    }
  }
  if (inWord) out.push(cur);
  return out;
}

/** shlex.quote(), for joinArgs(). */
export const shQuote = (a: string): string =>
  a === '' ? "''" : /^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'"'"'`)}'`;

const ATTRS = new Set([
  'priority',
  'family',
  'address',
  'mac',
  'ipset',
  'invert',
  'value',
  'port',
  'protocol',
  'to-port',
  'to-addr',
  'name',
  'group',
  'prefix',
  'level',
  'queue-size',
  'type',
  'set',
]);
const ELEMENTS = new Set([
  'rule',
  'source',
  'destination',
  'protocol',
  'service',
  'port',
  'icmp-block',
  'icmp-type',
  'masquerade',
  'forward-port',
  'source-port',
  'log',
  'nflog',
  'audit',
  'accept',
  'drop',
  'reject',
  'mark',
  'limit',
  'not',
  'NOT',
  'EOL',
  'tcp-mss-clamp',
]);
const ONE_ELEMENT = [
  'protocol',
  'service',
  'port',
  'icmp-block',
  'icmp-type',
  'masquerade',
  'forward-port',
  'source-port',
];

type Token = { element?: string; name?: string; value?: string };

function lexer(s: string): Token[] {
  const tokens: Token[] = [];
  for (const r of splitArgs(s)) {
    if (r.includes('=')) {
      const attr = r.split('=');
      if (attr.length !== 2 || !attr[0] || !attr[1]) {
        throw new FwError('INVALID_RULE', `internal error in _lexer(): ${r}`);
      }
      tokens.push({ name: attr[0], value: attr[1] });
    } else tokens.push({ element: r });
  }
  tokens.push({ element: 'EOL' });
  return tokens;
}

/** Rich_Limit's normal form: `1/minute` is kept as `1/m`. */
function limitValue(v: string): string {
  const s = v.split('/');
  return s.length === 2 && ['second', 'minute', 'hour', 'day'].includes(s[1]!)
    ? `${s[0]}/${s[1]![0]}`
    : v;
}

const elementName = (e: RichElement) => e.kind;
const actionName = (a: RichAction) => a.kind;

/** Rich_Rule._import_from_string() followed by check(). */
export function parseRich(input: string): RichRule {
  // stripNonPrintableCharacters()
  const s = [...input].filter((ch) => ch >= ' ' || ch === '\t' || ch === '\n').join('');
  if (!s) throw new FwError('INVALID_RULE', 'empty rule');
  const rule: RichRule = {
    priority: 0,
    family: null,
    source: null,
    destination: null,
    element: null,
    log: null,
    audit: null,
    action: null,
  };
  const tokens = lexer(s);
  if (tokens[0]?.element === 'EOL') throw new FwError('INVALID_RULE', 'empty rule');
  let attrs: Record<string, string | boolean> = {};
  const stack: string[] = [];
  const str = (k: string) => attrs[k] as string | undefined;
  for (let index = 0; ; index++) {
    const t = tokens[index]!;
    if (t.element === 'EOL' && stack.length === 1 && stack[0] === 'rule') break;
    const { element, name, value } = t;
    if (name) {
      if (!ATTRS.has(name)) throw new FwError('INVALID_RULE', `bad attribute '${name}'`);
    } else if (element !== undefined) {
      if (!ELEMENTS.has(element)) throw new FwError('INVALID_RULE', `unknown element ${element}`);
      if (element === 'source' && rule.source) {
        throw new FwError('INVALID_RULE', "more than one 'source' element");
      } else if (element === 'destination' && rule.destination) {
        throw new FwError('INVALID_RULE', "more than one 'destination' element");
      } else if (ONE_ELEMENT.includes(element) && rule.element) {
        throw new FwError(
          'INVALID_RULE',
          `more than one element. There cannot be both '${element}' and '${elementName(rule.element)}' in one rule.`,
        );
      } else if ((element === 'log' || element === 'nflog') && rule.log) {
        throw new FwError('INVALID_RULE', 'more than one logging element');
      } else if (element === 'audit' && rule.audit) {
        throw new FwError('INVALID_RULE', "more than one 'audit' element");
      } else if (['accept', 'drop', 'reject', 'mark'].includes(element) && rule.action) {
        throw new FwError(
          'INVALID_RULE',
          `more than one 'action' element. There cannot be both '${element}' and '${actionName(rule.action)}' in one rule.`,
        );
      }
    }
    const inEl = stack[stack.length - 1] ?? '';
    const back = () => {
      stack.pop();
      attrs = {};
      index--;
    };
    if (inEl === '') {
      if (!element && name) {
        if (name === 'family') {
          throw new FwError('INVALID_RULE', "'family' outside of rule. Use 'rule family=...'.");
        } else if (name === 'priority') {
          throw new FwError('INVALID_RULE', "'priority' outside of rule. Use 'rule priority=...'.");
        }
        throw new FwError(
          'INVALID_RULE',
          `'${name}' outside of any element. Use 'rule <element> ${name}= ...'.`,
        );
      } else if (!element!.includes('rule')) {
        throw new FwError(
          'INVALID_RULE',
          `'${element}' outside of rule. Use 'rule ... ${element} ...'.`,
        );
      } else stack.push('rule');
    } else if (inEl === 'rule') {
      if (name === 'family') {
        if (value !== 'ipv4' && value !== 'ipv6') {
          throw new FwError(
            'INVALID_RULE',
            `'family' attribute cannot have '${value}' value. Use 'ipv4' or 'ipv6' instead.`,
          );
        }
        rule.family = value;
      } else if (name === 'priority') {
        if (!/^\s*[-+]?\d+\s*$/.test(value!)) {
          throw new FwError('INVALID_PRIORITY', `invalid 'priority' attribute value '${value}'.`);
        }
        rule.priority = Number(value);
      } else if (name) {
        throw new FwError(
          'INVALID_RULE',
          name === 'protocol'
            ? "wrong 'protocol' usage. Use either 'rule protocol value=...' or  'rule [forward-]port protocol=...'."
            : `attribute '${name}' outside of any element. Use 'rule <element> ${name}= ...'.`,
        );
      } else stack.push(element!);
    } else if (inEl === 'source' || inEl === 'destination') {
      const allowed =
        inEl === 'source' ? ['address', 'mac', 'ipset', 'invert'] : ['address', 'ipset', 'invert'];
      if (name && allowed.includes(name)) attrs[name] = value!;
      else if (element === 'not' || element === 'NOT') attrs.invert = true;
      else {
        const addr = str('address') || undefined;
        const ipset = str('ipset') || undefined;
        const invert = Boolean(attrs.invert);
        if (inEl === 'source') {
          const mac = str('mac') ? str('mac')!.toUpperCase() : undefined;
          if (!addr && !mac && !ipset)
            throw new FwError('INVALID_RULE', 'no address, mac and ipset');
          rule.source = { addr, mac, ipset, invert };
        } else {
          if (!addr && !ipset) throw new FwError('INVALID_RULE', 'no address and ipset');
          rule.destination = { addr, ipset, invert };
        }
        back();
      }
    } else if (inEl === 'protocol') {
      if (name !== 'value') throw new FwError('INVALID_RULE', "invalid 'protocol' element");
      rule.element = { kind: 'protocol', value: value! };
      stack.pop();
    } else if (inEl === 'tcp-mss-clamp') {
      if (name === 'value') attrs.value = value!;
      else {
        rule.element = { kind: 'tcp-mss-clamp', value: str('value') };
        back();
      }
    } else if (inEl === 'service' || inEl === 'icmp-block' || inEl === 'icmp-type') {
      if (name !== 'name') throw new FwError('INVALID_RULE', `invalid '${inEl}' element`);
      rule.element = { kind: inEl, name: value! };
      stack.pop();
    } else if (inEl === 'port' || inEl === 'source-port') {
      if (name === 'port' || name === 'protocol') attrs[name] = value!;
      else {
        rule.element = { kind: inEl, port: str('port')!, protocol: str('protocol')! };
        back();
      }
    } else if (inEl === 'masquerade') {
      rule.element = { kind: 'masquerade' };
      back();
    } else if (inEl === 'forward-port') {
      if (name && ['port', 'protocol', 'to-port', 'to-addr'].includes(name)) attrs[name] = value!;
      else {
        rule.element = {
          kind: 'forward-port',
          port: str('port')!,
          protocol: str('protocol')!,
          toPort: str('to-port') ?? '',
          toAddr: str('to-addr') ?? '',
        };
        back();
      }
    } else if (inEl === 'log' || inEl === 'nflog') {
      const allowed = inEl === 'log' ? ['prefix', 'level'] : ['group', 'prefix', 'queue-size'];
      if (name && allowed.includes(name)) attrs[name] = value!;
      else if (element === 'limit') stack.push('limit');
      else {
        rule.log = {
          kind: inEl,
          prefix: str('prefix'),
          level: str('level'),
          group: str('group'),
          queueSize: str('queue-size'),
          limit: str('limit'),
        };
        back();
      }
    } else if (inEl === 'audit') {
      if (element === 'limit') stack.push('limit');
      else {
        rule.audit = { limit: str('limit') };
        back();
      }
    } else if (inEl === 'accept' || inEl === 'drop' || inEl === 'reject' || inEl === 'mark') {
      if (inEl === 'reject' && name === 'type') attrs.type = value!;
      else if (inEl === 'mark' && name === 'set') attrs.set = value!;
      else if (element === 'limit') stack.push('limit');
      else {
        const limit = str('limit');
        rule.action =
          inEl === 'reject'
            ? { kind: 'reject', type: str('type'), limit }
            : inEl === 'mark'
              ? { kind: 'mark', set: str('set'), limit }
              : { kind: inEl, limit };
        back();
      }
    } else if (inEl === 'limit') {
      if (name !== 'value') throw new FwError('INVALID_RULE', "invalid 'limit' element");
      attrs.limit = limitValue(value!);
      stack.pop();
    }
  }
  check(rule);
  return rule;
}

const checkAddress = (family: string, a: string) =>
  family === 'ipv4' ? checkIpMask(a) : family === 'ipv6' ? looksIp6(a) : false;

function checkLimit(v: string): void {
  const s = v.split('/');
  if (s.length !== 2) throw new FwError('INVALID_LIMIT', v);
  const [rate, d] = s;
  if (!/^\s*[-+]?\d+\s*$/.test(rate!)) throw new FwError('INVALID_LIMIT', v);
  if (Number(rate) < 1 || !['s', 'm', 'h', 'd'].includes(d!)) throw new FwError('INVALID_LIMIT', v);
  const mult = { s: 1, m: 60, h: 3600, d: 86400 }[d as 's'];
  if ((10000 * mult) / Number(rate) > 2 ** 32 - 1)
    throw new FwError('INVALID_LIMIT', `${v} too slow`);
}

const uint16 = (v: string) => /^\d+$/.test(v) && Number(v) <= 65535;
const uint32 = (v: string) => /^(0x[0-9a-fA-F]+|\d+)$/.test(v) && Number(v) <= 2 ** 32 - 1;

/** Rich_Rule.check() */
function check(r: RichRule): void {
  if (r.family === null) {
    if ((r.source && r.source.addr !== undefined) || r.destination) {
      throw new FwError('MISSING_FAMILY');
    }
    if (r.element?.kind === 'forward-port') throw new FwError('MISSING_FAMILY');
  }
  if (r.priority < -32768 || r.priority > 32767) {
    throw new FwError('INVALID_PRIORITY', "'priority' attribute must be between -32768 and 32767.");
  }
  if (r.element === null && (r.log === null || r.priority === 0)) {
    if (r.action === null) throw new FwError('INVALID_RULE', 'no element, no action');
    if (!r.source && !r.destination && r.priority === 0) {
      throw new FwError('INVALID_RULE', 'no element, no source, no destination');
    }
  }
  const k = r.element?.kind;
  if (!['icmp-block', 'forward-port', 'masquerade', 'tcp-mss-clamp'].includes(k ?? '')) {
    if (!r.log && !r.audit && !r.action) {
      throw new FwError('INVALID_RULE', 'no action, no log, no audit');
    }
  }
  if (r.source) {
    if (r.source.addr !== undefined) {
      if (r.family === null) throw new FwError('INVALID_FAMILY');
      if (r.source.mac) throw new FwError('INVALID_RULE', 'address and mac');
      if (r.source.ipset) throw new FwError('INVALID_RULE', 'address and ipset');
      if (!checkAddress(r.family, r.source.addr)) throw new FwError('INVALID_ADDR', r.source.addr);
    } else if (r.source.mac) {
      if (r.source.ipset) throw new FwError('INVALID_RULE', 'mac and ipset');
      if (!checkMac(r.source.mac)) throw new FwError('INVALID_MAC', r.source.mac);
    } else if (r.source.ipset) {
      if (!/^[\w.-]{1,31}$/.test(r.source.ipset))
        throw new FwError('INVALID_IPSET', r.source.ipset);
    }
  }
  if (r.destination) {
    if (r.destination.addr !== undefined) {
      if (r.family === null) throw new FwError('INVALID_FAMILY');
      if (r.destination.ipset) throw new FwError('INVALID_DESTINATION', 'address and ipset');
      if (!checkAddress(r.family, r.destination.addr)) {
        throw new FwError('INVALID_ADDR', r.destination.addr);
      }
    }
  }
  const e = r.element;
  const protocols = ['tcp', 'udp', 'sctp', 'dccp'];
  if (e?.kind === 'service') {
    if (!e.name) throw new FwError('INVALID_SERVICE', String(e.name));
  } else if (e?.kind === 'port' || e?.kind === 'source-port') {
    if (!checkPort(e.port ?? '')) throw new FwError('INVALID_PORT', String(e.port ?? 'None'));
    if (!protocols.includes(e.protocol)) throw new FwError('INVALID_PROTOCOL', e.protocol ?? '');
  } else if (e?.kind === 'protocol') {
    if (!/^\d+$/.test(e.value) ? !PROTOCOLS.has(e.value) : Number(e.value) > 255) {
      throw new FwError('INVALID_PROTOCOL', e.value);
    }
  } else if (e?.kind === 'masquerade') {
    if (r.action) throw new FwError('INVALID_RULE', 'masquerade and action');
    if (r.source?.mac) throw new FwError('INVALID_RULE', 'masquerade and mac source');
  } else if (e?.kind === 'icmp-block') {
    if (!e.name) throw new FwError('INVALID_ICMPTYPE', String(e.name));
    if (r.action) throw new FwError('INVALID_RULE', 'icmp-block and action');
  } else if (e?.kind === 'icmp-type') {
    if (!e.name) throw new FwError('INVALID_ICMPTYPE', String(e.name));
  } else if (e?.kind === 'forward-port') {
    if (!checkPort(e.port ?? '')) throw new FwError('INVALID_PORT', String(e.port));
    if (!protocols.includes(e.protocol)) throw new FwError('INVALID_PROTOCOL', e.protocol ?? '');
    if (e.toPort === '' && e.toAddr === '') throw new FwError('INVALID_PORT', '');
    if (e.toPort !== '' && !checkPort(e.toPort)) throw new FwError('INVALID_PORT', e.toPort);
    if (e.toAddr !== '' && !(r.family === 'ipv4' ? checkIp(e.toAddr) : looksIp6(e.toAddr))) {
      throw new FwError('INVALID_ADDR', e.toAddr);
    }
    if (r.family === null) throw new FwError('INVALID_FAMILY');
    if (r.action) throw new FwError('INVALID_RULE', 'forward-port and action');
  } else if (e?.kind === 'tcp-mss-clamp') {
    if (r.action) {
      throw new FwError(
        'INVALID_RULE',
        `tcp-mss-clamp and ${actionStr(r.action)} are mutually exclusive`,
      );
    }
    if (e.value && !(e.value === 'pmtu' || (/^\d+$/.test(e.value) && Number(e.value) >= 536))) {
      throw new FwError('INVALID_RULE', e.value);
    }
  }
  if (r.log) {
    if (r.log.prefix && r.log.prefix.length > 127) {
      throw new FwError('INVALID_LOG_PREFIX', "maximum accepted length of 'prefix' is 127.");
    }
    if (r.log.kind === 'log') {
      const levels = ['emerg', 'alert', 'crit', 'error', 'warning', 'notice', 'info', 'debug'];
      if (r.log.level && !levels.includes(r.log.level)) {
        throw new FwError('INVALID_LOG_LEVEL', r.log.level);
      }
    } else {
      if (r.log.group && !uint16(r.log.group)) {
        throw new FwError(
          'INVALID_NFLOG_GROUP',
          "nflog 'group' must be an integer between 0 and 65535.",
        );
      }
      if (r.log.queueSize && !uint16(r.log.queueSize)) {
        throw new FwError(
          'INVALID_NFLOG_QUEUE',
          "nflog 'queue-size' must be an integer between 0 and 65535.",
        );
      }
    }
    if (r.log.limit !== undefined) checkLimit(r.log.limit);
  }
  if (r.audit) {
    if (!r.action || r.action.kind === 'mark') {
      throw new FwError(
        'INVALID_AUDIT_TYPE',
        r.action ? "<class 'firewall.core.rich.Rich_Mark'>" : "<class 'NoneType'>",
      );
    }
    if (r.audit.limit !== undefined) checkLimit(r.audit.limit);
  }
  if (r.action) {
    if (r.action.kind === 'reject' && r.action.type) {
      if (!r.family) {
        throw new FwError(
          'INVALID_RULE',
          'When using reject type you must specify also rule family.',
        );
      }
      if (!REJECT_TYPES[r.family]!.includes(r.action.type)) {
        throw new FwError(
          'INVALID_RULE',
          `Wrong reject type ${r.action.type}.\nUse one of: ${REJECT_TYPES[r.family]!.join(', ')}.`,
        );
      }
    } else if (r.action.kind === 'mark') {
      const x = r.action.set;
      if (x === undefined) throw new FwError('INVALID_MARK', 'no value set');
      const parts = x.split('/');
      if (parts.length > 2 || !parts.every(uint32)) throw new FwError('INVALID_MARK', x);
    }
    if (r.action.limit !== undefined) checkLimit(r.action.limit);
  }
}

/** Protocol names /etc/protocols knows, for `protocol value=...`. The common ones. */
const PROTOCOLS = new Set(
  (
    'ip hopopt icmp igmp ggp ipencap st tcp egp igp pup udp hmp xns-idp rdp iso-tp4 dccp xtp ddp ' +
    'idpr-cmtp ipv6 ipv6-route ipv6-frag idrp rsvp gre esp ah skip ipv6-icmp ipv6-nonxt ' +
    'ipv6-opts rspf vmtp eigrp ospf ax.25 ipip etherip encap pim ipcomp vrrp l2tp isis sctp ' +
    'fc mobility-header udplite mpls-in-ip manet hip shim6 wesp rohc ethernet'
  ).split(' '),
);

const lim = (l?: string) => (l ? ` limit value="${l}"` : '');

function actionStr(a: RichAction): string {
  if (a.kind === 'reject') return `reject${a.type ? ` type="${a.type}"` : ''}${lim(a.limit)}`;
  if (a.kind === 'mark') return `mark set=${a.set}${lim(a.limit)}`;
  return `${a.kind}${lim(a.limit)}`;
}

function elementStr(e: RichElement): string {
  switch (e.kind) {
    case 'service':
      return `service name="${e.name}"`;
    case 'port':
    case 'source-port':
      return `${e.kind} port="${e.port}" protocol="${e.protocol}"`;
    case 'protocol':
      return `protocol value="${e.value}"`;
    case 'masquerade':
      return 'masquerade';
    case 'icmp-block':
    case 'icmp-type':
      return `${e.kind} name="${e.name}"`;
    case 'tcp-mss-clamp':
      return e.value ? `tcp-mss-clamp value="${e.value}"` : 'tcp-mss-clamp';
    case 'forward-port':
      return (
        `forward-port port="${e.port}" protocol="${e.protocol}"` +
        (e.toPort ? ` to-port="${e.toPort}"` : '') +
        (e.toAddr ? ` to-addr="${e.toAddr}"` : '')
      );
  }
}

/** Rich_Rule.__str__() */
export function richStr(r: RichRule): string {
  let s = 'rule';
  if (r.priority) s += ` priority="${r.priority}"`;
  if (r.family) s += ` family="${r.family}"`;
  if (r.source) {
    const src = r.source;
    s += ` source${src.invert ? ' NOT' : ''} `;
    s += src.addr ? `address="${src.addr}"` : src.mac ? `mac="${src.mac}"` : `ipset="${src.ipset}"`;
  }
  if (r.destination) {
    const d = r.destination;
    s += ` destination${d.invert ? ' NOT' : ''} ${d.addr ? `address="${d.addr}"` : `ipset="${d.ipset}"`}`;
  }
  if (r.element) s += ` ${elementStr(r.element)}`;
  if (r.log) {
    const l = r.log;
    s +=
      l.kind === 'log'
        ? ` log${l.prefix ? ` prefix="${l.prefix}"` : ''}${l.level ? ` level="${l.level}"` : ''}${lim(l.limit)}`
        : ` nflog${l.group ? ` group="${l.group}"` : ''}${l.prefix ? ` prefix="${l.prefix}"` : ''}` +
          `${l.queueSize ? ` queue-size="${l.queueSize}"` : ''}${lim(l.limit)}`;
  }
  if (r.audit) s += ` audit${lim(r.audit.limit)}`;
  if (r.action) s += ` ${actionStr(r.action)}`;
  return s;
}

/** The rule as firewalld stores it, or the error it gives. */
export const normalRich = (s: string): string => richStr(parseRich(s));
