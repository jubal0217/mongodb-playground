import { isDir, readFile, writeFile } from '../fs';
import { STRERROR, WAIT, connect as tcpConnect } from '../net';
import { LOGIN_USER } from '../image';
import type { Ask, Host, Server } from '../playground';
import { makeShell } from '../playground';
import { parse } from '../shell/parse';
import type { Call, Cmd, Session } from '../shell/run';
import { runScript } from '../shell/run';
import { ctime } from '../time';
import { findUser } from '../users';
import { getopt } from './getopt';

/**
 * ssh, simulated: no keys, no network. "Connecting" means the learner types on another server in
 * the playground. The servers run OpenSSH 9.9p1 (RHEL 9.7 and later); the laptop is a Linux with
 * OpenSSH 9.6p1. Their usage text, options and prompts are the same. Sources: openssh-portable
 * ssh.c, sshconnect.c, sshconnect2.c and clientloop.c at V_9_6_P1 and V_9_9_P1.
 */

/** The laptop's address on the lab network, as sshd logs it. */
export { LAPTOP_IP } from '../net';
import { LAPTOP_IP } from '../net';
/** What a client is offered once the key is refused: cloud-init turns password logins off. */
const METHODS = 'publickey,gssapi-keyex,gssapi-with-mic';
const USAGE = `usage: ssh [-46AaCfGgKkMNnqsTtVvXxYy] [-B bind_interface] [-b bind_address]
           [-c cipher_spec] [-D [bind_address:]port] [-E log_file]
           [-e escape_char] [-F configfile] [-I pkcs11] [-i identity_file]
           [-J destination] [-L address] [-l login_name] [-m mac_spec]
           [-O ctl_cmd] [-o option] [-P tag] [-p port] [-R address]
           [-S ctl_path] [-W host:port] [-w local_tun[:remote_tun]]
           destination [command [argument ...]]
       ssh [-Q query_option]
`;
const OPTS = '1246ab:c:e:fgi:kl:m:no:p:qstvxAB:CD:E:F:GI:J:KL:MNO:P:Q:R:S:TVw:W:XYy';

const fromLaptop = (c: Call) => c.s.host === c.s.playground.laptop;
const fail = (c: Call, text: string): number => (c.err(text), 255);

/** The file ssh keeps host keys in, for the user running it. */
function knownHostsPath(c: Call): string {
  if (fromLaptop(c)) return '/home/you/.ssh/known_hosts';
  return `${findUser(c.s.host, c.user)?.home ?? c.s.host.shell.home}/.ssh/known_hosts`;
}

/** /etc/hosts on the server, then its own names. The laptop knows no lab names (no DNS). */
function resolve(c: Call, name: string): string | null {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(name)) return name;
  if (fromLaptop(c)) return null;
  const hosts = readFile(c.s.host, '/etc/hosts', 'root');
  for (const line of 'content' in hosts ? hosts.content.split('\n') : []) {
    const [ip, ...names] = line.replace(/#.*/, '').trim().split(/\s+/);
    if (ip && names.some((n) => n.toLowerCase() === name.toLowerCase())) return ip;
  }
  return null;
}

export const ssh: Cmd = (c) => {
  const p = getopt('ssh', c.argv.slice(1), OPTS, {}, true);
  if ('error' in p) return fail(c, p.error + USAGE);
  const flags = new Map(p.opts);
  const dest = p.operands[0];
  if (flags.has('Q')) {
    c.info("(ssh -Q lists the algorithms ssh supports; the lab doesn't simulate it)");
    return 1;
  }
  if (!dest) return fail(c, USAGE);
  if (flags.has('A')) {
    c.info("(the lab doesn't forward your SSH agent, so ssh between servers is still refused)");
  }
  // -o StrictHostKeyChecking=no or accept-new saves a new host key without asking.
  const trustNew = p.opts.some(
    ([k, v]) => k === 'o' && /^stricthostkeychecking[= ](no|accept-new|off)$/i.test(v ?? ''),
  );
  const at = dest.lastIndexOf('@');
  // ssh lowercases a name it is given, though not an address.
  const host = /^[\d.]+$/.test(dest.slice(at + 1))
    ? dest.slice(at + 1)
    : dest.slice(at + 1).toLowerCase();
  const user = flags.get('l') ?? (at >= 0 ? dest.slice(0, at) : fromLaptop(c) ? 'you' : c.user);
  const port = flags.get('p') ?? '22';
  const command = p.operands.slice(1).join(' ') || null;

  const ip = resolve(c, host);
  if (ip === null) {
    if (fromLaptop(c)) {
      c.note(
        `Your laptop is outside the lab and has no DNS for the lab's names. SSH in by IP, for example ssh ${LOGIN_USER}@${c.s.playground.servers[0]!.ip}`,
      );
    } else c.note(`${host} isn't in this server's /etc/hosts yet.`, 'info');
    return fail(c, `ssh: Could not resolve hostname ${host}: Name or service not known\n`);
  }
  const self = c.s.playground.servers.findIndex((s) => s === c.s.host);
  const target =
    /^127\./.test(ip) && self >= 0 ? self : c.s.playground.servers.findIndex((s) => s.ip === ip);
  if (target < 0) {
    c.note(
      `No server in this lab has that address. The servers are at ${c.s.playground.servers.map((s) => s.ip).join(', ')}.`,
    );
    return fail(c, `ssh: connect to host ${host} port ${port}: No route to host\n`);
  }
  const server = c.s.playground.servers[target]!;
  // The TCP connection comes first: a firewall answers before any host key is shown.
  const outcome = tcpConnect(c.s.playground, c.s.host, server, Number(port), /^127\./.test(ip));
  if (outcome !== 'ok') {
    const limit = p.opts
      .filter(([k, v]) => k === 'o' && /^connecttimeout[= ]\d+$/i.test(v ?? ''))
      .map(([, v]) => Number(/(\d+)$/.exec(v!)![1]))
      .pop();
    c.s.playground.clock += outcome === 'timeout' && limit ? limit : WAIT[outcome];
    if (outcome !== 'refused') {
      c.note(
        `${server.name}'s firewall turned the connection away: port ${port} isn't open for your address there. On ${server.name}, firewall-cmd --get-active-zones shows which zone your address falls in.` +
          (fromLaptop(c)
            ? " A real server would need its provider's console now; sessions that are already open still work."
            : ''),
        'info',
      );
    }
    return fail(c, `ssh: connect to host ${host} port ${port}: ${STRERROR[outcome]}\n`);
  }
  if (port !== '22') {
    // Something else listens there (mongod): it closes on SSH's greeting.
    return fail(
      c,
      `kex_exchange_identification: Connection closed by remote host\nConnection closed by ${ip} port ${port}\n`,
    );
  }

  const known = readFile(c.s.host, knownHostsPath(c), c.user);
  const line = `${host} ssh-ed25519 ${server.hostKey}`;
  const isKnown = 'content' in known && known.content.split('\n').includes(line);
  if (!isKnown && trustNew) {
    c.err(`Warning: Permanently added '${host}' (ED25519) to the list of known hosts.\n`);
    remember(c, line + '\n');
  } else if (!isKnown) {
    c.out(
      `The authenticity of host '${host} (${ip})' can't be established.\n` +
        `ED25519 key fingerprint is SHA256:${server.fingerprint}.\n` +
        'This key is not known by any other names.\n',
    );
    c.ctl.ask = {
      ask: { kind: 'hostkey', target, user, host, command },
      prompt: 'Are you sure you want to continue connecting (yes/no/[fingerprint])? ',
    };
    return 0;
  }
  return connect(c, target, user, host, command);
};

/** The answer to the host key question: yes or the fingerprint goes on, no or Enter stops. */
export function answerHostKey(
  c: Call,
  ask: Extract<Ask, { kind: 'hostkey' }>,
  input: string,
): number {
  const server = c.s.playground.servers[ask.target]!;
  const a = input.trim();
  if (/^yes$/i.test(a) || a === `SHA256:${server.fingerprint}`) {
    c.err(`Warning: Permanently added '${ask.host}' (ED25519) to the list of known hosts.\n`);
    remember(c, `${ask.host} ssh-ed25519 ${server.hostKey}\n`);
    return connect(c, ask.target, ask.user, ask.host, ask.command);
  }
  if (!a || /^no$/i.test(a)) return fail(c, 'Host key verification failed.\n');
  if (/^y$/i.test(a)) c.note('ssh wants the whole word yes here, not y.');
  c.ctl.ask = { ask, prompt: "Please type 'yes', 'no' or the fingerprint: " };
  return 0;
}

/** Adds the key to known_hosts, making ~/.ssh first as ssh does. */
function remember(c: Call, line: string): void {
  const path = knownHostsPath(c);
  const dir = path.slice(0, path.lastIndexOf('/'));
  const fs = c.s.host.fs;
  const group = fromLaptop(c) ? 'you' : c.user;
  if (!isDir(c.s.host, dir)) fs.dirs[dir] = { owner: c.user, group, mode: 0o700 };
  writeFile(c.s.host, path, line, true, c.user);
}

function connect(
  c: Call,
  target: number,
  user: string,
  host: string,
  command: string | null,
): number {
  const server = c.s.playground.servers[target]!;
  const denied = (why: string) => {
    c.note(why);
    return fail(c, `${user}@${host}: Permission denied (${METHODS}).\n`);
  };
  if (!fromLaptop(c)) {
    return denied(
      'Your SSH key is on your laptop, not on the servers. Type exit to go back to the laptop, then ssh to the next server.',
    );
  }
  if (user === 'root') {
    // cloud-init's disable_root puts a forced command in front of root's key.
    c.out(`Please login as the user "${LOGIN_USER}" rather than the user "root".\n\n`);
    c.s.playground.clock += 10;
    if (!command) c.err(`Connection to ${host} closed.\n`);
    c.note(
      `Root login is off on these servers. The security checklist says to disable direct SSH root access. Log in as ${LOGIN_USER} and use sudo, as the docs do.`,
    );
    return 142;
  }
  if (user !== LOGIN_USER) return denied(`The lab servers have one login: ${LOGIN_USER}.`);
  if (command) return runRemote(c, server, command);
  // No message of the day for cloud-user: cockpit's "Activate the web console" file is readable
  // only by root and wheel, and pam_motd reads it as the user logging in. The servers are
  // registered with rhc, which also connects Insights, so its banner is gone too.
  // sshd prints Last login from the second login on, when lastlog has a record.
  if (server.lastLogin !== null)
    c.out(`Last login: ${ctime(server.lastLogin)} from ${LAPTOP_IP}\n`);
  c.ctl.login = target;
  return 0;
}

/** `ssh host cmd`: sshd hands the command to `bash -c` in the user's home. No banner, no tty. */
function runRemote(c: Call, server: Server, src: string): number {
  const r = parse(src);
  if (r.kind === 'unsupported') {
    c.info(`(the lab doesn't run ${r.what})`);
    return 1;
  }
  if (r.kind !== 'ok') {
    const token =
      r.kind === 'error' ? `near unexpected token \`${r.token}'` : 'unexpected end of file';
    c.err(`bash: -c: line 1: syntax error ${token}\n`);
    return 2;
  }
  const home = `/home/${LOGIN_USER}`;
  const saved: Pick<Host, 'shell' | 'outer'> = { shell: server.shell, outer: server.outer };
  server.shell = makeShell(
    LOGIN_USER,
    home,
    '/usr/local/bin:/usr/bin:/usr/local/sbin:/usr/sbin',
    false,
  );
  server.outer = [];
  const sub: Session = { ...c.s, host: server, inline: true, depth: c.s.depth + 1 };
  const ctl = { exit: false, code: 0 };
  try {
    const status = runScript(sub, r.script, { stdin: c.stdin, out: c.out, err: c.err }, ctl);
    return ctl.exit ? ctl.code : status;
  } finally {
    Object.assign(server, saved);
  }
}
