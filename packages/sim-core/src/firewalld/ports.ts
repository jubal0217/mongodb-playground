/**
 * Port and address checks from firewalld 1.3.4 (firewall/functions.py). Ports are numbers or
 * ranges; the service names getservbyname() would also accept aren't looked up.
 */

export type Range = [number] | [number, number];

/** getPortID(): a port number, -1 if it isn't one, -2 if it is too big. */
export function portId(port: string): number {
  const p = port.trim();
  if (!/^-?\d+$/.test(p)) return -1;
  const id = Number(p);
  if (id < 0) return -1;
  return id > 65535 ? -2 : id;
}

/** getPortRange(): `27017` or `27017-27019`, ends in either order. */
export function portRange(port: string): Range | number | null {
  if (/^\d+$/.test(port)) {
    const id = portId(port);
    return id >= 0 ? [id] : id;
  }
  const parts = port.split('-');
  if (parts.length === 2 && /^\d+$/.test(parts[0]!) && /^\d+$/.test(parts[1]!)) {
    const a = portId(parts[0]!);
    const b = portId(parts[1]!);
    if (a >= 0 && b >= 0) return a < b ? [a, b] : a > b ? [b, a] : [a];
  }
  return -1;
}

/** check_port() */
export function checkPort(port: string): boolean {
  const r = portRange(port);
  return Array.isArray(r) && !(r.length === 2 && r[0] >= r[1]);
}

const pair = (r: Range): [number, number] => (r.length === 1 ? [r[0], r[0]] : r);
const single = ([a, b]: [number, number]): Range => (a === b ? [a] : [a, b]);
export const rangeStr = (r: Range): string => r.join('-');

/** portInPortRange(): the port or range lies inside the other. */
export function portInRange(port: string, range: string): boolean {
  const p = portRange(port);
  const r = portRange(range);
  if (!Array.isArray(p) || !Array.isArray(r)) return false;
  if (p.length === 1) {
    return r.length === 1 ? p[0] === r[0] : p[0] >= r[0] && p[0] <= r[1]!;
  }
  return r.length === 2 && p[0] >= r[0] && p[0] <= r[1] && p[1]! >= r[0] && p[1]! <= r[1];
}

const sorted = (ranges: string[]): [number, number][] =>
  ranges
    .map((r) => portRange(r))
    .filter((r): r is Range => Array.isArray(r))
    .map(pair)
    .sort((a, b) => a[0] - b[0]);

/** coalescePortRange(): the merged range to add and the existing ones it swallows. */
export function coalesce(add: string, existing: string[]): { added: Range[]; removed: Range[] } {
  let c = pair(portRange(add) as Range);
  const removed: [number, number][] = [];
  for (const r of sorted(existing)) {
    if (c[0] <= r[0] && c[1] >= r[1]) removed.push(r);
    else if (c[0] <= r[0] && c[1] < r[1] && c[1] >= r[0]) {
      removed.push(r);
      c = [c[0], r[1]];
    } else if (c[0] > r[0] && c[1] >= r[1] && c[0] <= r[1]) {
      removed.push(r);
      c = [r[0], c[1]];
    }
  }
  return { added: [single(c)], removed: removed.map(single) };
}

/** breakPortRange(): taking a port or range out of the existing ranges. */
export function breakRange(
  remove: string,
  existing: string[],
): { added: Range[]; removed: Range[] } {
  const x = pair(portRange(remove) as Range);
  const removed: [number, number][] = [];
  const added: [number, number][] = [];
  for (const r of sorted(existing)) {
    if (x[0] <= r[0] && x[1] >= r[1]) removed.push(r);
    else if (x[0] <= r[0] && x[1] < r[1] && x[1] >= r[0]) {
      removed.push(r);
      added.push([x[1] + 1, r[1]]);
    } else if (x[0] > r[0] && x[1] >= r[1] && x[0] <= r[1]) {
      removed.push(r);
      added.push([r[0], x[0] - 1]);
    } else if (x[0] > r[0] && x[1] < r[1]) {
      removed.push(r);
      added.push([r[0], x[0] - 1], [x[1] + 1, r[1]]);
    }
  }
  return { added: added.map(single), removed: removed.map(single) };
}

/** inet_pton(AF_INET): four decimal parts of 0 to 255, no leading signs or spaces. */
export function checkIp(ip: string): boolean {
  const parts = ip.split('.');
  return parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
}

/** checkIPnMask(): an address, optionally with a prefix length or a dotted mask. */
export function checkIpMask(ip: string): boolean {
  const i = ip.indexOf('/');
  if (i < 0) return checkIp(ip);
  const addr = ip.slice(0, i);
  const mask = ip.slice(i + 1);
  if (!addr || !mask || !checkIp(addr)) return false;
  if (mask.includes('.')) return checkIp(mask);
  return /^\d+$/.test(mask) && Number(mask) >= 0 && Number(mask) <= 32;
}

/** check_mac() */
export const checkMac = (mac: string): boolean => /^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/.test(mac);

/** The lab's machines talk over IPv4 only, so an IPv6 source only has to look like one. */
export const looksIp6 = (ip: string): boolean =>
  /^[0-9A-Fa-f:]+(\/\d{1,3})?$/.test(ip) && ip.includes(':');

const toInt = (ip: string): number => ip.split('.').reduce((n, p) => n * 256 + Number(p), 0);

/** Whether an IPv4 address falls in `addr[/mask]` (prefix length or dotted mask). */
export function inSubnet(ip: string, net: string): boolean {
  if (!checkIp(ip) || !checkIpMask(net)) return false;
  const [addr, mask] = net.split('/');
  let bits = 32;
  if (mask !== undefined) {
    bits = mask.includes('.')
      ? toInt(mask)
          .toString(2)
          .split('')
          .filter((b) => b === '1').length
      : Number(mask);
  }
  if (bits === 0) return true;
  const shift = 32 - bits;
  return Math.floor(toInt(ip) / 2 ** shift) === Math.floor(toInt(addr!) / 2 ** shift);
}
