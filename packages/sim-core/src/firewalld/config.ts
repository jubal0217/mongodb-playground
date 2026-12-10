import { FwError } from './errors';
import type { RichRule } from './rich';
import { richStr } from './rich';

/**
 * Zones and policies as firewalld 1.3.4 holds them, and its XML files: the reader for the
 * shapes firewalld writes, and the writer in the order zone_writer() and policy_writer()
 * use (firewall/core/io/zone.py and policy.py), so a file firewalld would rewrite reads the same.
 */

export type Port = [port: string, protocol: string];
export type ForwardPort = [port: string, protocol: string, toPort: string, toAddr: string];

/** What zones and policies share (common_writer()). */
export interface Common {
  short: string;
  description: string;
  target: string;
  services: string[];
  ports: Port[];
  protocols: string[];
  icmpBlocks: string[];
  masquerade: boolean;
  forwardPorts: ForwardPort[];
  sourcePorts: Port[];
  /** Rich rules in their normal form. */
  rules: string[];
}

export interface Zone extends Common {
  interfaces: string[];
  sources: string[];
  icmpBlockInversion: boolean;
  forward: boolean;
}

export interface Policy extends Common {
  priority: number;
  ingress: string[];
  egress: string[];
}

export interface DirectRule {
  ipv: string;
  table: string;
  chain: string;
  priority: number;
  args: string[];
}

export interface Direct {
  chains: [ipv: string, table: string, chain: string][];
  rules: DirectRule[];
  passthroughs: [ipv: string, args: string[]][];
}

export const DEFAULT_POLICY_PRIORITY = -1;

export const emptyZone = (): Zone => ({
  short: '',
  description: '',
  target: 'default',
  services: [],
  ports: [],
  protocols: [],
  icmpBlocks: [],
  masquerade: false,
  forwardPorts: [],
  sourcePorts: [],
  rules: [],
  interfaces: [],
  sources: [],
  icmpBlockInversion: false,
  forward: false,
});

export const emptyPolicy = (): Policy => ({
  short: '',
  description: '',
  target: 'CONTINUE',
  services: [],
  ports: [],
  protocols: [],
  icmpBlocks: [],
  masquerade: false,
  forwardPorts: [],
  sourcePorts: [],
  rules: [],
  priority: DEFAULT_POLICY_PRIORITY,
  ingress: [],
  egress: [],
});

export const emptyDirect = (): Direct => ({ chains: [], rules: [], passthroughs: [] });

// --- a small XML reader, enough for firewalld's own files ---

interface Node {
  name: string;
  attrs: Record<string, string>;
  children: Node[];
  text: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
    e[0] === '#'
      ? String.fromCharCode(
          e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)),
        )
      : (ENTITIES[e] ?? m),
  );

export function parseXml(text: string): Node {
  const src = text.replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const root: Node = { name: '', attrs: {}, children: [], text: '' };
  const stack: Node[] = [root];
  const tag = /<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  let last = 0;
  for (let m = tag.exec(src); m; m = tag.exec(src)) {
    stack[stack.length - 1]!.text += unescape(src.slice(last, m.index));
    last = tag.lastIndex;
    const [, close, name, rawAttrs, selfClose] = m;
    if (close) {
      if (stack.length < 2 || stack[stack.length - 1]!.name !== name) {
        throw new FwError('INVALID_ZONE', 'not well-formed (invalid token)');
      }
      stack.pop();
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of rawAttrs!.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      attrs[a[1]!] = unescape(a[2] ?? a[3] ?? '');
    }
    const node: Node = { name: name!, attrs, children: [], text: '' };
    stack[stack.length - 1]!.children.push(node);
    if (!selfClose) stack.push(node);
  }
  if (stack.length !== 1) throw new FwError('INVALID_ZONE', 'no element found');
  const top = root.children[0];
  if (!top) throw new FwError('INVALID_ZONE', 'no element found');
  return top;
}

function readRule(n: Node): string {
  const r: RichRule = {
    priority: Number(n.attrs.priority ?? 0),
    family: n.attrs.family ?? null,
    source: null,
    destination: null,
    element: null,
    log: null,
    audit: null,
    action: null,
  };
  for (const c of n.children) {
    const a = c.attrs;
    const limit = c.children.find((x) => x.name === 'limit')?.attrs.value;
    switch (c.name) {
      case 'source':
        r.source = {
          addr: a.address,
          mac: a.mac?.toUpperCase(),
          ipset: a.ipset,
          invert: /^(true|yes)$/i.test(a.invert ?? ''),
        };
        break;
      case 'destination':
        r.destination = {
          addr: a.address,
          ipset: a.ipset,
          invert: /^(true|yes)$/i.test(a.invert ?? ''),
        };
        break;
      case 'service':
      case 'icmp-block':
      case 'icmp-type':
        r.element = { kind: c.name, name: a.name ?? '' };
        break;
      case 'port':
      case 'source-port':
        r.element = { kind: c.name, port: a.port ?? '', protocol: a.protocol ?? '' };
        break;
      case 'protocol':
        r.element = { kind: 'protocol', value: a.value ?? '' };
        break;
      case 'masquerade':
        r.element = { kind: 'masquerade' };
        break;
      case 'tcp-mss-clamp':
        r.element = { kind: 'tcp-mss-clamp', value: a.value };
        break;
      case 'forward-port':
        r.element = {
          kind: 'forward-port',
          port: a.port ?? '',
          protocol: a.protocol ?? '',
          toPort: a['to-port'] ?? '',
          toAddr: a['to-addr'] ?? '',
        };
        break;
      case 'log':
        r.log = { kind: 'log', prefix: a.prefix, level: a.level, limit };
        break;
      case 'nflog':
        r.log = {
          kind: 'nflog',
          group: a.group,
          prefix: a.prefix,
          queueSize: a['queue-size'],
          limit,
        };
        break;
      case 'audit':
        r.audit = { limit };
        break;
      case 'accept':
      case 'drop':
        r.action = { kind: c.name, limit };
        break;
      case 'reject':
        r.action = { kind: 'reject', type: a.type, limit };
        break;
      case 'mark':
        r.action = { kind: 'mark', set: a.set, limit };
        break;
    }
  }
  return richStr(r);
}

function readCommon(top: Node, into: Common): void {
  for (const c of top.children) {
    const a = c.attrs;
    switch (c.name) {
      case 'short':
        into.short = c.text;
        break;
      case 'description':
        into.description = c.text;
        break;
      case 'service':
        if (a.name && !into.services.includes(a.name)) into.services.push(a.name);
        break;
      case 'port':
        into.ports.push([a.port ?? '', a.protocol ?? '']);
        break;
      case 'protocol':
        into.protocols.push(a.value ?? '');
        break;
      case 'icmp-block':
        into.icmpBlocks.push(a.name ?? '');
        break;
      case 'masquerade':
        into.masquerade = true;
        break;
      case 'forward-port':
        into.forwardPorts.push([
          a.port ?? '',
          a.protocol ?? '',
          a['to-port'] ?? '',
          a['to-addr'] ?? '',
        ]);
        break;
      case 'source-port':
        into.sourcePorts.push([a.port ?? '', a.protocol ?? '']);
        break;
      case 'rule':
        into.rules.push(readRule(c));
        break;
    }
  }
}

export function readZone(text: string): Zone {
  const top = parseXml(text);
  const z = emptyZone();
  z.target = top.attrs.target ?? 'default';
  readCommon(top, z);
  for (const c of top.children) {
    if (c.name === 'interface' && c.attrs.name) z.interfaces.push(c.attrs.name);
    else if (c.name === 'source') {
      if (c.attrs.address) z.sources.push(c.attrs.address);
      else if (c.attrs.mac) z.sources.push(c.attrs.mac.toUpperCase());
      else if (c.attrs.ipset) z.sources.push(`ipset:${c.attrs.ipset}`);
    } else if (c.name === 'icmp-block-inversion') z.icmpBlockInversion = true;
    else if (c.name === 'forward') z.forward = true;
  }
  return z;
}

export function readPolicy(text: string): Policy {
  const top = parseXml(text);
  const p = emptyPolicy();
  p.target = top.attrs.target ?? 'CONTINUE';
  if (top.attrs.priority !== undefined) p.priority = Number(top.attrs.priority);
  readCommon(top, p);
  for (const c of top.children) {
    if (c.name === 'ingress-zone' && c.attrs.name) p.ingress.push(c.attrs.name);
    else if (c.name === 'egress-zone' && c.attrs.name) p.egress.push(c.attrs.name);
  }
  return p;
}

export function readDirect(text: string): Direct {
  const top = parseXml(text);
  const d = emptyDirect();
  for (const c of top.children) {
    const a = c.attrs;
    if (c.name === 'chain') d.chains.push([a.ipv ?? '', a.table ?? '', a.chain ?? '']);
    else if (c.name === 'rule') {
      d.rules.push({
        ipv: a.ipv ?? '',
        table: a.table ?? '',
        chain: a.chain ?? '',
        priority: Number(a.priority ?? 0),
        args: splitWords(c.text),
      });
    } else if (c.name === 'passthrough') d.passthroughs.push([a.ipv ?? '', splitWords(c.text)]);
  }
  return d;
}

const splitWords = (s: string) => s.trim().split(/\s+/).filter(Boolean);

// --- the writer: saxutils.XMLGenerator as firewalld drives it ---

const escText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** saxutils.quoteattr() */
function quoteAttr(v: string): string {
  let s = escText(v).replace(/\n/g, '&#10;').replace(/\r/g, '&#13;').replace(/\t/g, '&#9;');
  if (s.includes('"')) s = s.includes("'") ? `"${s.replace(/"/g, '&quot;')}"` : `'${s}'`;
  else s = `"${s}"`;
  return s;
}

const attrStr = (attrs: [string, string | undefined][]) =>
  attrs
    .filter((a): a is [string, string] => a[1] !== undefined)
    .map(([k, v]) => ` ${k}=${quoteAttr(v)}`)
    .join('');
const el = (name: string, attrs: [string, string | undefined][] = []) =>
  `<${name}${attrStr(attrs)}/>`;

/** uniqify(): first occurrence of each, in order. */
const uniq = <T>(xs: T[]): T[] => {
  const seen = new Set<string>();
  return xs.filter((x) => {
    const k = JSON.stringify(x);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

function writeRule(rule: string, parse: (s: string) => RichRule): string {
  const r = parse(rule);
  const lines: string[] = [];
  const withLimit = (name: string, attrs: [string, string | undefined][], limit?: string) =>
    limit
      ? `    <${name}${attrStr(attrs)}>\n      ${el('limit', [['value', limit]])}\n    </${name}>`
      : `    ${el(name, attrs)}`;
  lines.push(
    `  <rule${attrStr([
      ['family', r.family ?? undefined],
      ['priority', r.priority ? String(r.priority) : undefined],
    ])}>`,
  );
  if (r.source) {
    lines.push(
      `    ${el('source', [
        ['address', r.source.addr],
        ['mac', r.source.mac],
        ['ipset', r.source.ipset],
        ['invert', r.source.invert ? 'True' : undefined],
      ])}`,
    );
  }
  if (r.destination) {
    lines.push(
      `    ${el('destination', [
        ['address', r.destination.addr],
        ['ipset', r.destination.ipset],
        ['invert', r.destination.invert ? 'True' : undefined],
      ])}`,
    );
  }
  const e = r.element;
  if (e) {
    let attrs: [string, string | undefined][] = [];
    if (e.kind === 'service' || e.kind === 'icmp-block' || e.kind === 'icmp-type')
      attrs = [['name', e.name]];
    else if (e.kind === 'port' || e.kind === 'source-port') {
      attrs = [
        ['port', e.port],
        ['protocol', e.protocol],
      ];
    } else if (e.kind === 'protocol') attrs = [['value', e.value]];
    else if (e.kind === 'tcp-mss-clamp')
      attrs = [['value', e.value && e.value !== 'pmtu' ? e.value : undefined]];
    else if (e.kind === 'forward-port') {
      attrs = [
        ['port', e.port],
        ['protocol', e.protocol],
        ['to-port', e.toPort || undefined],
        ['to-addr', e.toAddr || undefined],
      ];
    }
    lines.push(`    ${el(e.kind, attrs)}`);
  }
  if (r.log) {
    const l = r.log;
    lines.push(
      l.kind === 'log'
        ? withLimit(
            'log',
            [
              ['prefix', l.prefix || undefined],
              ['level', l.level || undefined],
            ],
            l.limit,
          )
        : withLimit(
            'nflog',
            [
              ['group', l.group || undefined],
              ['prefix', l.prefix || undefined],
              ['queue-size', l.queueSize || undefined],
            ],
            l.limit,
          ),
    );
  }
  if (r.audit) lines.push(withLimit('audit', [], r.audit.limit));
  if (r.action) {
    const a = r.action;
    const attrs: [string, string | undefined][] =
      a.kind === 'reject' ? [['type', a.type]] : a.kind === 'mark' ? [['set', a.set]] : [];
    lines.push(withLimit(a.kind, attrs, a.limit));
  }
  lines.push('  </rule>');
  return lines.join('\n') + '\n';
}

function writeCommon(o: Common, parse: (s: string) => RichRule): string {
  let s = '';
  if (o.short) s += `  <short>${escText(o.short)}</short>\n`;
  if (o.description) s += `  <description>${escText(o.description)}</description>\n`;
  for (const v of uniq(o.services)) s += `  ${el('service', [['name', v]])}\n`;
  for (const [p, proto] of uniq(o.ports))
    s += `  ${el('port', [
      ['port', p],
      ['protocol', proto],
    ])}\n`;
  for (const v of uniq(o.protocols)) s += `  ${el('protocol', [['value', v]])}\n`;
  for (const v of uniq(o.icmpBlocks)) s += `  ${el('icmp-block', [['name', v]])}\n`;
  if (o.masquerade) s += `  ${el('masquerade')}\n`;
  for (const [p, proto, tp, ta] of uniq(o.forwardPorts)) {
    s += `  ${el('forward-port', [
      ['port', p],
      ['protocol', proto],
      ['to-port', tp || undefined],
      ['to-addr', ta || undefined],
    ])}\n`;
  }
  for (const [p, proto] of uniq(o.sourcePorts)) {
    s += `  ${el('source-port', [
      ['port', p],
      ['protocol', proto],
    ])}\n`;
  }
  for (const rule of o.rules) s += writeRule(rule, parse);
  return s;
}

const HEADER = '<?xml version="1.0" encoding="utf-8"?>\n';

export function writeZone(z: Zone, parse: (s: string) => RichRule): string {
  let s = `${HEADER}<zone${attrStr([['target', z.target !== 'default' ? z.target : undefined]])}>\n`;
  s += writeCommon(z, parse);
  for (const i of uniq(z.interfaces)) s += `  ${el('interface', [['name', i]])}\n`;
  for (const src of uniq(z.sources)) {
    s += src.startsWith('ipset:')
      ? `  ${el('source', [['ipset', src.slice(6)]])}\n`
      : `  ${el('source', [['address', src]])}\n`;
  }
  if (z.icmpBlockInversion) s += `  ${el('icmp-block-inversion')}\n`;
  if (z.forward) s += `  ${el('forward')}\n`;
  return s + '</zone>\n';
}

export function writePolicy(p: Policy, parse: (s: string) => RichRule): string {
  let s = `${HEADER}<policy${attrStr([
    ['priority', p.priority !== DEFAULT_POLICY_PRIORITY ? String(p.priority) : undefined],
    ['target', p.target],
  ])}>\n`;
  s += writeCommon(p, parse);
  for (const z of uniq(p.ingress)) s += `  ${el('ingress-zone', [['name', z]])}\n`;
  for (const z of uniq(p.egress)) s += `  ${el('egress-zone', [['name', z]])}\n`;
  return s + '</policy>\n';
}

export function writeDirect(d: Direct): string {
  let s = `${HEADER}<direct>\n`;
  for (const [ipv, table, chain] of d.chains) {
    s += `  ${el('chain', [
      ['ipv', ipv],
      ['table', table],
      ['chain', chain],
    ])}\n`;
  }
  for (const r of d.rules) {
    s += `  <rule${attrStr([
      ['ipv', r.ipv],
      ['table', r.table],
      ['chain', r.chain],
      ['priority', String(r.priority)],
    ])}>${escText(r.args.join(' '))}</rule>\n`;
  }
  for (const [ipv, args] of d.passthroughs) {
    s += `  <passthrough${attrStr([['ipv', ipv]])}>${escText(args.join(' '))}</passthrough>\n`;
  }
  return s + '</direct>\n';
}
