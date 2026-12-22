import { readFile } from '../fs';
import { bootTime, hexId, processes } from '../machine';
import { LAPTOP_IP } from '../net';
import type { Server } from '../playground';
import type { Call, Cmd } from '../shell/run';
import { COLUMNS } from '../term';
import { now } from '../time';
import { opts } from './fileops';
import { hostsLookup, loggedIn } from './sysinfo';

const server = (c: Call) => c.s.host as Server;

/** The VM's virtio NIC: a 52:54:00 (QEMU) MAC made up from the server's name. */
export function mac(sv: Server): string {
  const h = hexId(`${sv.name}:mac`, 6);
  return `52:54:00:${h.slice(0, 2)}:${h.slice(2, 4)}:${h.slice(4, 6)}`;
}

/** The IPv6 link-local address the kernel makes from the MAC (EUI-64). */
function linkLocal(sv: Server): string {
  const b = mac(sv)
    .split(':')
    .map((x) => parseInt(x, 16));
  b[0]! ^= 2;
  const hex = (x: number, y: number) => ((x << 8) | y).toString(16);
  return `fe80::${hex(b[0]!, b[1]!)}:${hex(b[2]!, 0xff)}:${hex(0xfe, b[3]!)}:${hex(b[4]!, b[5]!)}`;
}

/** NetworkManager's DHCP lease from the cloud: a day, from a few seconds after boot. */
function leaseLeft(c: Call): number {
  const t = now(c.s.playground) - bootTime(c.s.playground) - 5;
  return 86400 - (t % 86400);
}

// ---------------------------------------------------------------------------------------------
// ip

export const ip: Cmd = (c) => {
  const args = c.argv.slice(1);
  let family: 4 | 6 | null = null;
  let brief = false;
  let oneline = false;
  while (args[0]?.startsWith('-')) {
    const a = args.shift()!;
    if (a === '-4') family = 4;
    else if (a === '-6') family = 6;
    else if (a === '-br' || a === '-brief') brief = true;
    else if (a === '-o' || a === '-oneline') oneline = true;
    else if (/^-c(olor)?(=.*)?$/.test(a)) continue;
    else {
      c.err(`Option "${a}" is unknown, try "ip -help".\n`);
      return 255;
    }
  }
  const obj = args.shift();
  if (obj === undefined) {
    c.err('Usage: ip [ OPTIONS ] OBJECT { COMMAND | help }\n');
    c.info('(the real ip lists its objects and options here)');
    return 255;
  }
  const sv = server(c);
  const objects: [string, string][] = [
    ['address', 'a'],
    ['link', 'l'],
    ['route', 'r'],
    ['neighbour', 'n'],
    ['neighbor', 'n'],
  ];
  const hit = objects.find(
    ([full, short]) => obj === short || (obj.length >= 1 && full.startsWith(obj)),
  );
  if (!hit) {
    c.err(`Object "${obj}" is unknown, try "ip help".\n`);
    return 1;
  }
  const kind = hit[0];
  const verb = args[0] && !['dev', 'eth0', 'lo'].includes(args[0]) ? args.shift()! : 'show';
  if (!['show', 'list', 'lst', 'sh', 's', 'ls', 'l'].includes(verb)) {
    if (c.user !== 'root') {
      c.err('RTNETLINK answers: Operation not permitted\n');
      return 2;
    }
    c.info(
      `(ip ${kind} ${verb} isn't simulated yet; the lab's network stays as the cloud set it up)`,
    );
    return 1;
  }
  const dev = args[0] === 'dev' ? args[1] : args[0];
  if (dev !== undefined && dev !== 'lo' && dev !== 'eth0') {
    c.err(`Device "${dev}" does not exist.\n`);
    return 1;
  }
  if (kind === 'route') {
    if (family === 6) {
      c.out('fe80::/64 dev eth0 proto kernel metric 1024 pref medium\n');
      return 0;
    }
    c.out(`default via ${LAPTOP_IP} dev eth0 proto dhcp src ${sv.ip} metric 100 \n`);
    c.out(`10.0.0.0/24 dev eth0 proto kernel scope link src ${sv.ip} metric 100 \n`);
    return 0;
  }
  if (kind === 'neighbour') {
    c.out(`${LAPTOP_IP} dev eth0 lladdr 52:54:00:4e:2d:11 REACHABLE\n`);
    return 0;
  }
  const left = leaseLeft(c);
  const ifs = [
    {
      n: 1,
      name: 'lo',
      flags: '<LOOPBACK,UP,LOWER_UP>',
      head: 'mtu 65536 qdisc noqueue state UNKNOWN',
      state: 'UNKNOWN',
      qlen: ' qlen 1000',
      link: 'link/loopback 00:00:00:00:00:00 brd 00:00:00:00:00:00',
      mac: '00:00:00:00:00:00',
      v4: ['inet 127.0.0.1/8 scope host lo', 'valid_lft forever preferred_lft forever'],
      v6: ['inet6 ::1/128 scope host ', 'valid_lft forever preferred_lft forever'],
      brief4: '127.0.0.1/8',
      brief6: '::1/128',
    },
    {
      n: 2,
      name: 'eth0',
      flags: '<BROADCAST,MULTICAST,UP,LOWER_UP>',
      head: 'mtu 1500 qdisc fq_codel state UP',
      state: 'UP',
      qlen: ' qlen 1000',
      link: `link/ether ${mac(sv)} brd ff:ff:ff:ff:ff:ff`,
      mac: mac(sv),
      v4: [
        `inet ${sv.ip}/24 brd 10.0.0.255 scope global dynamic noprefixroute eth0`,
        `valid_lft ${left}sec preferred_lft ${left}sec`,
      ],
      v6: [
        `inet6 ${linkLocal(sv)}/64 scope link noprefixroute `,
        'valid_lft forever preferred_lft forever',
      ],
      brief4: `${sv.ip}/24`,
      brief6: `${linkLocal(sv)}/64`,
    },
  ].filter((i) => dev === undefined || i.name === dev);
  for (const i of ifs) {
    if (brief) {
      const tail =
        kind === 'link'
          ? `${i.mac} ${i.flags} `
          : [family !== 6 ? i.brief4 : '', family !== 4 ? i.brief6 : ''].filter(Boolean).join(' ') +
            ' ';
      c.out(`${i.name.padEnd(16)} ${i.state.padEnd(14)} ${tail}\n`);
      continue;
    }
    const mode = kind === 'link' ? ' mode DEFAULT' : '';
    if (oneline) {
      // -o: one line each, continuation lines joined with a backslash.
      if (kind === 'link') {
        c.out(
          `${i.n}: ${i.name}: ${i.flags} ${i.head}${mode} group default${i.qlen}\\    ${i.link}\n`,
        );
        continue;
      }
      if (family !== 6) c.out(`${i.n}: ${i.name}    ${i.v4[0]}\\       ${i.v4[1]}\n`);
      if (family !== 4) c.out(`${i.n}: ${i.name}    ${i.v6[0]}\\       ${i.v6[1]}\n`);
      continue;
    }
    c.out(`${i.n}: ${i.name}: ${i.flags} ${i.head}${mode} group default${i.qlen}\n`);
    if (kind === 'link' || family === null) c.out(`    ${i.link}\n`);
    if (kind === 'link') continue;
    if (family !== 6) c.out(`    ${i.v4[0]}\n       ${i.v4[1]}\n`);
    if (family !== 4) c.out(`    ${i.v6[0]}\n       ${i.v6[1]}\n`);
  }
  return 0;
};

// ---------------------------------------------------------------------------------------------
// ss

interface Sock {
  proto: 'tcp' | 'udp';
  state: string;
  recv: number;
  send: number;
  local: string;
  peer: string;
  /** Who owns it: shown with -p to root, or to that user. */
  owner: string;
  proc: string;
}

/** The sockets on a server: sshd, chronyd, mongod where bindIp says, the learner's session. */
function sockets(c: Call): Sock[] {
  const sv = server(c);
  const pg = c.s.playground;
  const pid = (comm: string) => processes(pg, sv, false).find((p) => p.comm === comm)?.pid ?? 0;
  const sshd = pid('sshd');
  const chronyd = pid('chronyd');
  const list: Sock[] = [
    {
      proto: 'tcp',
      state: 'LISTEN',
      recv: 0,
      send: 128,
      local: '0.0.0.0:22',
      peer: '0.0.0.0:*',
      owner: 'root',
      proc: `users:(("sshd",pid=${sshd},fd=3))`,
    },
  ];
  if (sv.mongod) {
    sv.mongod.listen.forEach((addr, k) => {
      list.push({
        proto: 'tcp',
        state: 'LISTEN',
        recv: 0,
        send: 4096,
        local: addr,
        peer: '0.0.0.0:*',
        owner: 'mongod',
        proc: `users:(("mongod",pid=${sv.mongod!.pid},fd=${9 + k}))`,
      });
    });
  }
  list.push({
    proto: 'tcp',
    state: 'LISTEN',
    recv: 0,
    send: 128,
    local: '[::]:22',
    peer: '[::]:*',
    owner: 'root',
    proc: `users:(("sshd",pid=${sshd},fd=4))`,
  });
  if (loggedIn(c)) {
    const port = 50000 + (parseInt(hexId(`${sv.name}:${sv.lastLogin ?? pg.start}`, 4), 16) % 15000);
    const priv = processes(pg, sv, true).find((p) => p.cmd === 'sshd-session: cloud-user [priv]');
    list.push({
      proto: 'tcp',
      state: 'ESTAB',
      recv: 0,
      send: 0,
      local: `${sv.ip}:22`,
      peer: `${LAPTOP_IP}:${port}`,
      owner: 'root',
      proc: `users:(("sshd-session",pid=${(priv?.pid ?? 0) + 12},fd=4),("sshd-session",pid=${priv?.pid ?? 0},fd=4))`,
    });
  }
  list.push(
    {
      proto: 'udp',
      state: 'UNCONN',
      recv: 0,
      send: 0,
      local: '127.0.0.1:323',
      peer: '0.0.0.0:*',
      owner: 'chrony',
      proc: `users:(("chronyd",pid=${chronyd},fd=5))`,
    },
    {
      proto: 'udp',
      state: 'UNCONN',
      recv: 0,
      send: 0,
      local: '[::1]:323',
      peer: '[::]:*',
      owner: 'chrony',
      proc: `users:(("chronyd",pid=${chronyd},fd=6))`,
    },
  );
  return list;
}

/** ss's column layout (iproute2's render_calc_width): spare width shared out, last first. */
export function ssRender(
  rows: string[][],
  header: string[],
  align: ('l' | 'r')[],
  delims: string[],
): string {
  const all = [header, ...rows];
  const n = header.length;
  const widths = header.map((_, j) => {
    const max = Math.max(...all.map((r) => r[j]!.length));
    return Math.min(j > 0 && max ? max + delims[j]!.length : max, COLUMNS);
  });
  // Lines of columns that fit; the spare space goes evenly, the remainder to the last ones.
  let start = 0;
  let len = 0;
  for (let j = 0; j < n; j++) {
    len += widths[j]!;
    const last = j === n - 1;
    if (!last && len < COLUMNS) continue;
    let end = j;
    if (len > COLUMNS && j > start) {
      len -= widths[j]!;
      end = j - 1;
    }
    if (len !== COLUMNS) {
      const cols = end - start + 1;
      const pad = COLUMNS - len;
      const each = Math.floor(pad / cols);
      let rem = pad % cols;
      for (let k = end; k >= start; k--) {
        widths[k]! += each + (rem > 0 ? 1 : 0);
        if (rem > 0) rem--;
      }
    }
    start = end + 1;
    len = 0;
    if (end !== j) j = end;
  }
  const line = (r: string[]) =>
    r
      .map((v, j) => {
        const d = j ? delims[j]! : '';
        const room = widths[j]! - d.length;
        return d + (align[j] === 'r' ? v.padStart(room) : v.padEnd(room));
      })
      .join('');
  return all.map((r) => line(r) + '\n').join('');
}

export const ss: Cmd = (c) => {
  const o = opts(c, 'ss', 'tulnpaes46xHrswoimO', {
    tcp: ['t', 0],
    udp: ['u', 0],
    listening: ['l', 0],
    numeric: ['n', 0],
    processes: ['p', 0],
    all: ['a', 0],
    summary: ['s', 0],
    'no-header': ['H', 0],
  });
  if (typeof o === 'number') return o;
  if (o.has('s') || o.has('x') || o.has('e') || o.has('i') || o.has('m') || o.has('o')) {
    c.info("(that ss view isn't simulated yet; ss -tlnp lists what listens)");
    return 1;
  }
  let socks = sockets(c);
  const tcp = o.has('t') || !o.has('u');
  const udp = o.has('u') || !o.has('t');
  socks = socks.filter((s) => (s.proto === 'tcp' ? tcp : udp));
  if (o.has('6')) socks = socks.filter((s) => s.local.startsWith('['));
  if (o.has('4')) socks = socks.filter((s) => !s.local.startsWith('['));
  if (o.has('l')) socks = socks.filter((s) => s.state === 'LISTEN' || s.state === 'UNCONN');
  else if (!o.has('a')) socks = socks.filter((s) => s.state === 'ESTAB');
  const both = tcp && udp && !(o.has('t') || o.has('u'));
  const showProc = o.has('p');
  const header = [
    ...(both || (o.has('t') && o.has('u')) ? ['Netid'] : []),
    'State',
    'Recv-Q',
    'Send-Q',
    'Local Address:',
    'Port',
    'Peer Address:',
    'Port',
    ...(showProc ? ['Process'] : []),
  ];
  const netid = header[0] === 'Netid';
  const split = (a: string) => {
    const k = a.lastIndexOf(':');
    return [a.slice(0, k + 1), a.slice(k + 1)];
  };
  const rows = socks.map((s) => [
    ...(netid ? [s.proto] : []),
    s.state,
    String(s.recv),
    String(s.send),
    ...split(s.local),
    ...split(s.peer),
    // ss prints the process list as ` users:(...)`, with a leading space.
    ...(showProc ? [c.user === 'root' || c.user === s.owner ? ' ' + s.proc : ''] : []),
  ]);
  const align = header.map((h) => (h.endsWith('Address:') ? 'r' : 'l')) as ('l' | 'r')[];
  const delims = header.map((h, j) => (j === 0 || h === 'Port' || h === 'Process' ? '' : ' '));
  const text = ssRender(rows, header, align, delims);
  c.out(o.has('H') ? text.split('\n').slice(1).join('\n') : text);
  return 0;
};

// ---------------------------------------------------------------------------------------------
// getent

export const getent: Cmd = (c) => {
  const args = c.argv.slice(1).filter((a) => !a.startsWith('-'));
  const db = args[0];
  if (db === undefined) {
    c.err(
      "getent: wrong number of arguments\nTry `getent --help' or `getent --usage' for more information.\n",
    );
    return 1;
  }
  const sv = server(c);
  const keys = args.slice(1);
  if (db === 'passwd' || db === 'group') {
    const r = readFile(sv, `/etc/${db}`, 'root');
    const lines = 'error' in r ? [] : r.content.split('\n').filter(Boolean);
    if (!keys.length) {
      c.out(lines.map((l) => l + '\n').join(''));
      return 0;
    }
    let status = 0;
    for (const k of keys) {
      const l = lines.find((x) => x.split(':')[0] === k || x.split(':')[2] === k);
      if (l) c.out(l + '\n');
      else status = 2;
    }
    return status;
  }
  if (db !== 'hosts' && db !== 'ahosts' && db !== 'ahostsv4') {
    c.err(
      `Unknown database: ${db}\nTry \`getent --help' or \`getent --usage' for more information.\n`,
    );
    return 1;
  }
  if (!keys.length) {
    const r = readFile(sv, '/etc/hosts', 'root');
    if ('error' in r) return 0;
    for (const raw of r.content.split('\n')) {
      const f = raw.replace(/#.*/, '').trim().split(/\s+/);
      if (f.length >= 2) c.out(`${f[0]!.padEnd(15)} ${f.slice(1).join(' ')}\n`);
    }
    return 0;
  }
  let status = 0;
  for (const k of keys) {
    const found = resolve(sv, k);
    // getent hosts asks for IPv6 first, so a name with both (localhost) shows ::1.
    const pick =
      db === 'hosts'
        ? (found.find((h) => h.ip.includes(':')) ?? found[0])
        : found.find((h) => !h.ip.includes(':'));
    if (!pick) {
      status = 2;
      continue;
    }
    if (db === 'hosts') c.out(`${pick.ip.padEnd(15)} ${pick.names.join(' ')}\n`);
    else
      c.out(
        `${pick.ip.padEnd(15)} STREAM ${pick.names[0]}\n${pick.ip.padEnd(15)} DGRAM  \n${pick.ip.padEnd(15)} RAW    \n`,
      );
  }
  return status;
};

/** What a name resolves to on a server: /etc/hosts, then its own name (nss-myhostname). */
function resolve(sv: Server, name: string): { ip: string; names: string[] }[] {
  const found = hostsLookup(sv, name);
  if (found.length) return found;
  if (name === sv.hostname || name === sv.hostname.split('.')[0])
    return [{ ip: sv.ip, names: [sv.hostname] }];
  return [];
}

// ---------------------------------------------------------------------------------------------
// ping

/** A round trip in ms: a little slower for the first (ARP), loopback fastest. Illustrative. */
function rtt(sv: Server, seq: number, local: boolean, t: number): number {
  const jitter = parseInt(hexId(`${sv.name}:${t}:${seq}`, 4), 16) / 65536;
  if (local) return 0.025 + jitter * 0.03;
  return (seq === 1 ? 0.55 : 0.22) + jitter * 0.25;
}

/** iputils' time format: three significant digits. */
const ms = (v: number) =>
  v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toFixed(3);

export const ping: Cmd = (c) => {
  const o = opts(c, 'ping', 'c:W:w:i:qn46s:t:I:', {});
  if (typeof o === 'number') {
    return 2;
  }
  const dest = o.args[0];
  if (dest === undefined) {
    c.err('ping: usage error: Destination address required\n');
    return 1;
  }
  const sv = server(c);
  const pg = c.s.playground;
  const isIp = /^\d+\.\d+\.\d+\.\d+$/.test(dest);
  let ipAddr = dest;
  let name: string | null = null;
  if (!isIp) {
    // iputils asks for any address family: a name with an IPv6 line (localhost) gets ::1.
    const all = resolve(sv, dest);
    const found = all.find((h) => h.ip === '::1') ?? all.find((h) => !h.ip.includes(':'));
    if (!found) {
      if (/\./.test(dest) && !/\.(example\.(net|com|org)|localdomain|local)$/.test(dest)) {
        c.info("(the lab's servers ping each other; it doesn't send pings to the internet)");
        return 1;
      }
      c.err(`ping: ${dest}: Name or service not known\n`);
      return 2;
    }
    ipAddr = found.ip;
    name = found.names[0] ?? dest;
  }
  const v6 = ipAddr === '::1';
  const local = v6 || ipAddr.startsWith('127.') || ipAddr === sv.ip;
  const target = pg.servers.find((s) => s.ip === ipAddr);
  if (!local && !target && !ipAddr.startsWith('10.0.0.')) {
    c.info("(the lab's servers ping each other; it doesn't send pings to the internet)");
    return 1;
  }
  const answers = local || (!!target && !(target.firewalld?.panic ?? false));
  const forever = o.val('c') === undefined;
  const count = forever ? 4 : Math.max(1, Number(o.val('c')));
  const shown = name ? `${name} (${ipAddr})` : ipAddr;
  c.out(
    v6
      ? `PING ${name}(${shown}) 56 data bytes\n`
      : `PING ${name ?? ipAddr} (${ipAddr}) 56(84) bytes of data.\n`,
  );
  const t0 = now(pg);
  const times: number[] = [];
  for (let seq = 1; seq <= count; seq++) {
    if (!answers) continue;
    const r = rtt(sv, seq, local, t0);
    times.push(r);
    if (!o.has('q')) c.out(`64 bytes from ${shown}: icmp_seq=${seq} ttl=64 time=${ms(r)} ms\n`);
  }
  pg.clock += count - 1;
  if (forever) c.out('^C\n');
  const span =
    count === 1 ? 0 : (count - 1) * 1000 + 1 + Math.floor(times.reduce((a, b) => a + b, 0));
  c.out(`\n--- ${name ?? ipAddr} ping statistics ---\n`);
  const loss = Math.round(((count - times.length) * 100) / count);
  c.out(
    `${count} packets transmitted, ${times.length} received, ${loss}% packet loss, time ${span}ms\n`,
  );
  if (times.length) {
    const min = Math.min(...times);
    const max = Math.max(...times);
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    const mdev = Math.sqrt(times.reduce((a, b) => a + b * b, 0) / times.length - avg * avg);
    c.out(
      `rtt min/avg/max/mdev = ${[min, avg, max, mdev].map((v) => v.toFixed(3)).join('/')} ms\n`,
    );
  } else c.out('\n');
  if (forever && c.tty) c.info('(ping runs until Ctrl+C; the lab stops it after 4 replies)');
  return times.length ? 0 : 1;
};
