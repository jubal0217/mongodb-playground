import type { Ask, Server } from '../playground';
import type { Package } from '../packages/catalog';
import { EL10, GPG_KEY, REPO, evr, findPackage, nevra } from '../packages/catalog';
import { installPackage, removePackage } from '../packages/install';
import {
  COLS,
  calcColumns,
  fill,
  formatNumber,
  progressLine,
  stepLine,
  totalLine,
} from '../packages/format';
import type { Repo } from '../packages/repos';
import { readRepos } from '../packages/repos';
import type { Call, Cmd } from '../shell/run';
import { localeTime, timedelta } from '../time';

/**
 * dnf 4.14 as on RHEL 9.8; yum is the same program. Sources: dnf 4.14.0, libdnf 0.69.0 and
 * librepo 1.19.0, checked against the copies in the UBI 9.8 image. Download speeds and times are
 * illustrative; sizes, versions and messages are real.
 */

type DnfAsk = Extract<Ask, { kind: 'dnf' }>;
interface Opts {
  yes: boolean;
  quiet: boolean;
  nogpgcheck: boolean;
}

const SUPERUSER =
  'Error: This command has to be run with superuser privileges (under the root user on most systems).\n';
/** dnf's default metadata_expire is 48 hours; subscription-manager sets 24 for Red Hat's repos. */
const EXPIRE = { rhel: 86400, other: 172800 };
const KEY_URL = 'https://pgp.mongodb.com/server-9.asc';
/** The address CloudFront answered from when the research was done. Illustrative. */
const MONGODB_IP = '18.161.97.21';

const server = (c: Call): Server => c.s.host as Server;
const rule = (ch: string) => ch.repeat(COLS) + '\n';

export const dnf: Cmd = (c) => {
  const o: Opts = { yes: false, quiet: false, nogpgcheck: false };
  const words: string[] = [];
  for (const a of c.argv.slice(1)) {
    if (a === '-y' || a === '--assumeyes') o.yes = true;
    else if (a === '-q' || a === '--quiet') o.quiet = true;
    else if (a === '--nogpgcheck') o.nogpgcheck = true;
    else if (a.startsWith('-')) {
      c.info(`(dnf ${a} isn't simulated; the lab knows -y, -q and --nogpgcheck)`);
      return 1;
    } else words.push(a);
  }
  const [sub, ...args] = words;
  const say = (t: string) => void (o.quiet ? undefined : c.out(t));
  // subscription-manager's dnf plugin prints first, on every run.
  say(
    c.user === 'root'
      ? 'Updating Subscription Management repositories.\n'
      : 'Not root, Subscription Management repositories not updated\n',
  );
  switch (sub) {
    case 'install':
    case 'in':
      if (c.user !== 'root') return superuser(c);
      if (!args.length) {
        c.err('Error: Need to pass a list of pkgs to install\n');
        return 1;
      }
      return install(c, args, o);
    case 'makecache':
      if (c.user !== 'root') return superuser(c);
      if (!metadata(c, o)) return 1;
      say('Metadata cache created.\n');
      return 0;
    case 'repolist':
      return repolist(c, o);
    case 'remove':
    case 'erase':
    case 'rm':
      if (c.user !== 'root') return superuser(c);
      return remove(c, args, o);
    case 'list':
    case 'info':
      return listOrInfo(c, sub, args, o);
    default:
      c.info(
        sub
          ? `(dnf ${sub} isn't simulated yet; the lab runs install, remove, list, info, makecache and repolist)`
          : '(dnf with no command prints its help, which the lab leaves out)',
      );
      return 1;
  }
};

function superuser(c: Call): number {
  c.err(SUPERUSER);
  c.note(
    'Installing or removing packages changes the system, so dnf needs root. The docs run it with sudo.',
  );
  return 1;
}

function repolist(c: Call, o: Opts): number {
  const repos = readRepos(c.s.host)
    .filter((r) => r.enabled)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const w = Math.max(...repos.map((r) => r.id.length)) + 1;
  if (!o.quiet) c.out(`${'repo id'.padEnd(w)}repo name\n`);
  for (const r of repos) c.out(`${r.id.padEnd(w)}${r.name}\n`);
  return 0;
}

/**
 * Loads each enabled repository's metadata, downloading what's missing or expired, as dnf does
 * before any command that needs packages. Returns the repositories, or null after an error.
 */
function metadata(c: Call, o: Opts): Repo[] | null {
  const srv = server(c);
  const pg = c.s.playground;
  const repos = readRepos(c.s.host).filter((r) => r.enabled);
  // dnf keeps each repository's cache in a directory named after its id and a hash of its
  // baseurl, so a corrected baseurl means a fresh download.
  const key = (r: Repo) => (r.kind === 'rhel' ? r.id : `${r.id} ${r.baseurl}`);
  for (const r of repos) {
    const at = srv.dnf.fetched[key(r)];
    const fresh = at !== undefined && pg.clock - at < EXPIRE[r.kind === 'rhel' ? 'rhel' : 'other'];
    if (fresh) continue;
    if (r.kind === 'missing') {
      // librepo fetches repodata/repomd.xml first; a wrong baseurl gets a 404 there.
      const url = r.baseurl.replace(/\/?$/, '/') + 'repodata/repomd.xml';
      // libdnf shows the progress line even for a failed fetch: here, CloudFront's 390-byte error page.
      if (!o.quiet) c.out(progressLine(r.name, 390, 0, 1126) + '\n');
      c.err(
        `Errors during downloading metadata for repository '${r.id}':\n` +
          `  - Status code: 404 for ${url} (IP: ${MONGODB_IP})\n` +
          `Error: Failed to download metadata for repo '${r.id}': Cannot download repomd.xml: Cannot download repodata/repomd.xml: All mirrors were tried\n`,
      );
      c.note(
        `The baseurl in the repo file doesn't point at a MongoDB repository. Check it against the install page's RHEL 9 tab: https://repo.mongodb.org/yum/redhat/9/mongodb-org/9.0/x86_64/`,
      );
      return null;
    }
    if (r.kind === 'mongodb-other') {
      c.info(`(the lab carries MongoDB 9.0 only; ${r.baseurl} isn't simulated)`);
      return null;
    }
    if (!o.quiet) {
      c.out(
        r.kind === 'rhel'
          ? progressLine(r.name, r.id.includes('appstream') ? 64_225_280 : 37_748_736, 3) + '\n'
          : progressLine(r.name, REPO.metadataBytes, 0, REPO.metadataBytes * 2.7) + '\n',
      );
    }
    pg.clock += r.kind === 'rhel' ? 3 : 1;
    srv.dnf.fetched[key(r)] = pg.clock;
  }
  // The newest download decides the age; dnf leaves the line out when that was just now.
  const newest = Math.max(...repos.map((r) => srv.dnf.fetched[key(r)] ?? -Infinity));
  const age = pg.clock - newest;
  if (!o.quiet && repos.length && age > 0) {
    c.out(
      `Last metadata expiration check: ${timedelta(age)} ago on ${localeTime(pg.start + newest)}.\n`,
    );
  }
  return repos;
}

/** What a package spec matches: name, glob, or name with version or version-release. */
function matches(spec: string, p: { name: string; version: string; release: string }): boolean {
  const glob = (s: string) =>
    new RegExp(
      '^' +
        s
          .replace(/[.+^${}()|[\]\\]/g, '\\$&')
          .replace(/\*/g, '.*')
          .replace(/\?/g, '.') +
        '$',
    );
  const forms = [
    p.name,
    `${p.name}-${p.version}`,
    `${p.name}-${p.version}-${p.release}`,
    `${p.name}.x86_64`,
  ];
  return forms.some((f) => glob(spec).test(f));
}

function install(c: Call, specs: string[], o: Opts): number {
  const repos = metadata(c, o);
  if (!repos) return 1;
  const el9 = repos.some((r) => r.kind === 'mongodb-el9');
  const el10 = repos.some((r) => r.kind === 'mongodb-el10');
  const say = (t: string) => void (o.quiet ? undefined : c.out(t));

  const wanted: string[] = [];
  const missing: string[] = [];
  for (const spec of specs) {
    if (!/^mongodb/.test(spec)) {
      c.info(`(the lab installs MongoDB's packages; ${spec} isn't simulated)`);
      return 1;
    }
    const versions = el9 ? REPO.versions : el10 ? EL10.versions : {};
    const all = Object.entries(versions).flatMap(([name, list]) =>
      list.map((vr) => ({
        name,
        version: vr.split('-')[0]!,
        release: vr.split('-').slice(1).join('-'),
      })),
    );
    const hits = all.filter((p) => matches(spec, p));
    if (!hits.length) {
      say(`No match for argument: ${spec}\n`);
      missing.push(spec);
      continue;
    }
    for (const name of new Set(hits.map((h) => h.name))) {
      const pkg = findPackage(name)!;
      if (!hits.some((h) => h.name === name && h.version === pkg.version)) {
        c.info(`(the lab installs only the newest 9.0 packages, such as ${nevra(pkg)})`);
        return 1;
      }
      if (!wanted.includes(name)) wanted.push(name);
    }
  }
  if (missing.length) {
    c.err(`Error: Unable to find a match: ${missing.join(' ')}\n`);
    if (!el9 && !el10) {
      c.note(
        "RHEL's own repositories don't have MongoDB. Add MongoDB's repository file first, as the install page's \"Configure the repository\" step does.",
      );
    }
    return 1;
  }
  if (el10) return el10Problem(c, wanted);

  const srv = server(c);
  for (const name of wanted) {
    const inst = srv.rpm[name];
    if (inst) say(`Package ${name}-${inst.evr}.${inst.arch} is already installed.\n`);
  }
  const plan = closure(wanted).filter((n) => !srv.rpm[n]);
  say('Dependencies resolved.\n');
  if (!plan.length) {
    say('Nothing to do.\nComplete!\n');
    return 0;
  }
  if (!o.quiet) c.out(table(plan, wanted));
  const ask: DnfAsk = {
    kind: 'dnf',
    step: 'confirm',
    packages: plan,
    requested: wanted,
    quiet: o.quiet,
  };
  if (!o.yes) {
    c.ctl.ask = { ask, prompt: 'Is this ok [y/N]: ' };
    return 0;
  }
  return download(c, ask, true);
}

/** Every package the requested ones need, requested first. */
function closure(names: string[]): string[] {
  const out: string[] = [];
  const visit = (n: string) => {
    if (out.includes(n)) return;
    out.push(n);
    for (const r of findPackage(n)?.requires ?? []) visit(r);
  };
  names.forEach(visit);
  return out;
}

type Row = [name: string, arch: string, evr: string, repo: string, size: string];

/** output.py list_transaction: a table of sections, its columns fitted with calcColumns. */
function txTable(sections: [string, Row[]][]): string {
  const rows = sections.flatMap(([, r]) => r);
  const len = (k: number) => rows.map((r) => r[k]!.length);
  const archWidth = Math.max(...len(1));
  const w = calcColumns([len(0), [], len(2), len(3), []], [1, archWidth, 1, 1, 5], 2, COLS, '  ');
  const pick = (width: number, short: string, long: string) =>
    width >= long.length ? long : short;
  const row = (r: Row) =>
    ` ${r[0].padEnd(w[0]!)} ${r[1].padEnd(w[1]!)} ${r[2].padEnd(w[2]!)} ${r[3].padEnd(w[3]!)} ${r[4].padStart(w[4]!)}\n`;
  let s =
    rule('=') +
    row([
      'Package',
      pick(w[1]!, 'Arch', 'Architecture'),
      'Version',
      pick(w[3]!, 'Repo', 'Repository'),
      'Size',
    ]);
  s += rule('=');
  for (const [title, list] of sections) {
    if (list.length)
      s +=
        title +
        '\n' +
        [...list]
          .sort((a, b) => (a[0] < b[0] ? -1 : 1))
          .map(row)
          .join('');
  }
  return s;
}

const summary = (verb: string, n: number) =>
  `\nTransaction Summary\n${rule('=')}${verb}  ${n} Package${n === 1 ? '' : 's'}\n\n`;

/** The install table, the summary and the sizes. */
function table(plan: string[], wanted: string[]): string {
  const pkgs = plan.map((n) => findPackage(n)!);
  const rows = (names: string[]): Row[] =>
    pkgs
      .filter((p) => names.includes(p.name))
      .map((p) => [p.name, p.arch, evr(p), REPO.id, formatNumber(p.downloadSize)]);
  return (
    txTable([
      ['Installing:', rows(wanted)],
      ['Installing dependencies:', rows(plan.filter((n) => !wanted.includes(n)))],
    ]) +
    summary('Install', plan.length) +
    `Total download size: ${formatNumber(pkgs.reduce((a, p) => a + p.downloadSize, 0))}\n` +
    `Installed size: ${formatNumber(pkgs.reduce((a, p) => a + p.installedSize, 0))}\n`
  );
}

/** The answer to "Is this ok [y/N]:", for the transaction or for the key. */
export function answerDnf(c: Call, ask: DnfAsk, input: string): number {
  const yes = /^(y|yes)$/i.test(input.trim());
  if (ask.step === 'remove') {
    if (yes) return erase(c, ask);
    c.err('Operation aborted.\n');
    return 1;
  }
  if (ask.step === 'confirm') {
    if (yes) return download(c, ask, false);
    c.err('Operation aborted.\n');
    return 1;
  }
  if (yes) {
    if (!ask.quiet) c.err('Key imported successfully\n');
    server(c).dnf.keys.push(GPG_KEY.keyId);
    return transaction(c, ask);
  }
  c.err("Didn't install any keys\n");
  return gpgFailed(c, ask, KEY_URL);
}

function mongoRepo(c: Call): Repo | undefined {
  return readRepos(c.s.host).find((r) => r.enabled && r.kind === 'mongodb-el9');
}

/** Downloads the packages, then checks their signatures against the repository's key. */
function download(c: Call, ask: DnfAsk, yes: boolean): number {
  const pkgs = ask.packages.map((n) => findPackage(n)!);
  const pg = c.s.playground;
  if (!ask.quiet) {
    c.out('Downloading Packages:\n');
    // dnf numbers them in the order they finish; small ones first is typical. Illustrative.
    [...pkgs]
      .sort((a, b) => a.downloadSize - b.downloadSize || (a.name < b.name ? -1 : 1))
      .forEach((p, k) =>
        c.out(
          progressLine(`(${k + 1}/${pkgs.length}): ${p.file}`, p.downloadSize, 1, p.downloadSize) +
            '\n',
        ),
      );
    const total = pkgs.reduce((a, p) => a + p.downloadSize, 0);
    c.out(rule('-') + totalLine(total, 3) + '\n');
  }
  pg.clock += 3;

  const repo = mongoRepo(c);
  if (!repo?.gpgcheck || server(c).dnf.keys.includes(GPG_KEY.keyId)) return transaction(c, ask);
  const key = repo.gpgkey?.split(/[\s,]+/)[0] ?? '';
  if (!key) return gpgFailed(c, ask, '');
  if (key !== KEY_URL) {
    if (
      !/^https?:\/\/pgp\.mongodb\.com\/server-[^/]+\.asc$/.test(key) ||
      /server-[5-8]\.0\.asc$/.test(key)
    ) {
      c.info(`(the lab knows MongoDB's 9.0 key, ${KEY_URL}; ${key} isn't simulated)`);
      return 1;
    }
    // librepo's message for the failed key download; dnf adds no "Error:" in front of it.
    c.err(`Status code: 404 for ${key} (IP: ${MONGODB_IP})\n`);
    c.note(
      `MongoDB's 9.0 key is server-9.asc, not ${key.slice(key.lastIndexOf('/') + 1)}. Fix gpgkey in the repo file.`,
    );
    return 1;
  }
  if (!ask.quiet) c.out(progressLine(repo.name, GPG_KEY.bytes, 0, 9318) + '\n');
  c.err(
    `Importing GPG key ${GPG_KEY.keyId}:\n` +
      ` Userid     : "${GPG_KEY.userid}"\n` +
      ` Fingerprint: ${GPG_KEY.fingerprint}\n` +
      ` From       : ${KEY_URL}\n`,
  );
  if (!yes) {
    c.ctl.ask = { ask: { ...ask, step: 'gpg' }, prompt: 'Is this ok [y/N]: ' };
    return 0;
  }
  if (!ask.quiet) c.err('Key imported successfully\n');
  server(c).dnf.keys.push(GPG_KEY.keyId);
  return transaction(c, ask);
}

function gpgFailed(c: Call, ask: DnfAsk, url: string): number {
  for (const n of ask.packages) {
    const p = findPackage(n)!;
    c.err(
      `Public key for ${p.file} is not installed. Failing package is: ${nevra(p)}\n GPG Keys are configured as: ${url}\n`,
    );
  }
  c.err('Error: GPG check FAILED\n');
  return 1;
}

/**
 * rpm's transaction, in dependency order. Scriptlet output (systemctl enable) appears after its
 * "Running scriptlet" line. The order and the final scriptlet row are illustrative.
 */
function transaction(c: Call, ask: DnfAsk): number {
  const say = (t: string) => void (ask.quiet ? undefined : c.out(t));
  const order = installOrder(ask.packages);
  const n = order.length;
  say(
    'Running transaction check\nTransaction check succeeded.\nRunning transaction test\nTransaction test succeeded.\nRunning transaction\n',
  );
  say(stepLine('Preparing', '', 1, 1) + '\n');
  order.forEach((p, k) => {
    if (p.scripts?.pre) say(stepLine('Running scriptlet', nevra(p), k + 1, n) + '\n');
    say(stepLine('Installing', nevra(p), k + 1, n) + '\n');
    const out = installPackage(
      server(c),
      p,
      ask.requested.includes(p.name) ? 'user' : 'dependency',
      c.s.playground.clock,
    );
    if (p.scripts?.post) say(stepLine('Running scriptlet', nevra(p), k + 1, n) + '\n');
    // Scriptlet output goes through dnf's logger at info level, so -q hides it.
    if (out) say(out + '\n\n');
  });
  say(stepLine('Running scriptlet', nevra(order[n - 1]!), n, n) + '\n');
  [...order]
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .forEach((p, k) => say(stepLine('Verifying', nevra(p), k + 1, n) + '\n'));
  say('\nInstalled:\n');
  [...order]
    .sort((a, b) => (nevra(a) < nevra(b) ? -1 : 1))
    .forEach((p) => say(`  ${nevra(p).padEnd(COLS - 2)}\n`));
  say('\nComplete!\n');
  c.s.playground.clock += 15;
  return 0;
}

/** Packages before the ones that need them; among equals, by name. */
function installOrder(names: string[]): Package[] {
  const out: Package[] = [];
  const visit = (name: string) => {
    if (out.some((p) => p.name === name) || !names.includes(name)) return;
    const p = findPackage(name)!;
    [...p.requires].sort().forEach(visit);
    out.push(p);
  };
  [...names].sort().forEach(visit);
  return out;
}

/**
 * Only the RHEL 10 repository is configured: its server and mongos need a newer glibc than
 * RHEL 9 has, so libsolv can't install them. The message's format is libdnf's; which lines it
 * picks and their order are illustrative.
 */
function el10Problem(c: Call, wanted: string[]): number {
  const repo = readRepos(c.s.host).find((r) => r.enabled && r.kind === 'mongodb-el10')!;
  const full = (name: string) => `${name}-${findPackage(name)!.version}-${EL10.release}.x86_64`;
  const bad = (name: string): string | undefined => {
    if (EL10.unsatisfied[name]) return name;
    for (const r of [...(findPackage(name)?.requires ?? [])].sort()) if (bad(r)) return r;
    return undefined;
  };
  const start = wanted.find((w) => bad(w));
  if (!start) {
    c.info('(the lab simulates the RHEL 10 repository only for packages that need the server)');
    return 1;
  }
  const lines: string[] = [];
  let cur = start;
  while (!EL10.unsatisfied[cur]) {
    const next = [...(findPackage(cur)?.requires ?? [])].sort().find((r) => bad(r))!;
    lines.push(
      `package ${full(cur)} from ${repo.id} requires ${next}, but none of the providers can be installed`,
    );
    cur = next;
  }
  lines.push('cannot install the best candidate for the job');
  for (const req of EL10.unsatisfied[cur]!)
    lines.push(`nothing provides ${req} needed by ${full(cur)} from ${repo.id}`);
  c.err(
    `Error: \n Problem: ${lines[0]}\n${lines
      .slice(1)
      .map((l) => `  - ${l}\n`)
      .join('')}`,
  );
  c.out(
    "(try to add '--skip-broken' to skip uninstallable packages or '--nobest' to use not only best candidate packages)\n",
  );
  c.note(
    "The baseurl points at MongoDB's RHEL 10 packages, which need a newer glibc than RHEL 9 has. Use the install page's RHEL 9 tab: .../yum/redhat/9/mongodb-org/9.0/x86_64/",
  );
  return 1;
}

/**
 * dnf remove. With clean_requirements_on_remove (RHEL's default), packages that were only there
 * as dependencies go too. It works from the rpm database, so no repository metadata is loaded.
 */
function remove(c: Call, specs: string[], o: Opts): number {
  const srv = server(c);
  const say = (t: string) => void (o.quiet ? undefined : c.out(t));
  const installed = Object.keys(srv.rpm).map((n) => findPackage(n)!);
  const named: string[] = [];
  for (const spec of specs) {
    const hits = installed.filter((p) => matches(spec, p));
    if (!hits.length) say(`No match for argument: ${spec}\n`);
    for (const p of hits) if (!named.includes(p.name)) named.push(p.name);
  }
  if (!named.length) {
    c.info("(nothing the lab installed matches; the image's own packages aren't simulated)");
    return 1;
  }
  const going = new Set(named);
  const needs = (n: string, set: Set<string>) => findPackage(n)!.requires.some((r) => set.has(r));
  const dependents: string[] = [];
  for (let changed = true; changed;) {
    changed = false;
    for (const p of installed) {
      if (!going.has(p.name) && needs(p.name, going)) {
        going.add(p.name);
        dependents.push(p.name);
        changed = true;
      }
    }
  }
  const unused: string[] = [];
  for (let changed = true; changed;) {
    changed = false;
    const staying = installed.filter((p) => !going.has(p.name)).map((p) => p.name);
    for (const p of installed) {
      if (going.has(p.name) || srv.rpm[p.name]!.reason !== 'dependency') continue;
      if (!staying.some((s) => s !== p.name && findPackage(s)!.requires.includes(p.name))) {
        going.add(p.name);
        unused.push(p.name);
        changed = true;
      }
    }
  }
  const rows = (names: string[]): Row[] =>
    names
      .map((n) => findPackage(n)!)
      .map((p) => [
        p.name,
        p.arch,
        evr(p),
        `@${srv.rpm[p.name]!.repo}`,
        formatNumber(p.installedSize),
      ]);
  const all = [...going];
  say('Dependencies resolved.\n');
  if (!o.quiet) {
    c.out(
      txTable([
        ['Removing:', rows(named)],
        ['Removing dependent packages:', rows(dependents)],
        ['Removing unused dependencies:', rows(unused)],
      ]) +
        summary('Remove', all.length) +
        `Freed space: ${formatNumber(all.reduce((a, n) => a + findPackage(n)!.installedSize, 0))}\n`,
    );
  }
  const ask: DnfAsk = {
    kind: 'dnf',
    step: 'remove',
    packages: all,
    requested: named,
    quiet: o.quiet,
  };
  if (!o.yes) {
    c.ctl.ask = { ask, prompt: 'Is this ok [y/N]: ' };
    return 0;
  }
  return erase(c, ask);
}

/** rpm erases the packages that need others first: the reverse of the install order. */
function erase(c: Call, ask: DnfAsk): number {
  const say = (t: string) => void (ask.quiet ? undefined : c.out(t));
  const order = installOrder(ask.packages).reverse();
  const n = order.length;
  say(
    'Running transaction check\nTransaction check succeeded.\nRunning transaction test\nTransaction test succeeded.\nRunning transaction\n',
  );
  say(stepLine('Preparing', '', 1, 1) + '\n');
  order.forEach((p, k) => {
    const name = nevra(p);
    if (p.scripts?.preun) say(stepLine('Running scriptlet', name, k + 1, n) + '\n');
    const { preun, warnings } = removePackage(server(c), p);
    if (preun) say(preun + '\n\n');
    say(stepLine('Erasing', name, k + 1, n) + '\n');
    // rpm's warnings land in dnf's scriptlet capture, so they print on stdout even with -q.
    if (warnings) c.out(warnings + '\n\n');
    if (p.scripts?.postun) say(stepLine('Running scriptlet', name, k + 1, n) + '\n');
  });
  [...order]
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .forEach((p, k) => say(stepLine('Verifying', nevra(p), k + 1, n) + '\n'));
  say('\nRemoved:\n');
  [...order]
    .sort((a, b) => (nevra(a) < nevra(b) ? -1 : 1))
    .forEach((p) => say(`  ${nevra(p).padEnd(COLS - 2)}\n`));
  say('\nComplete!\n');
  c.s.playground.clock += 5;
  return 0;
}

/**
 * dnf list and dnf info: installed packages from the rpm database, available ones from the
 * repository's newest. An available package at the installed version is hidden, as dnf does.
 */
function listOrInfo(c: Call, sub: 'list' | 'info', args: string[], o: Opts): number {
  let which = 'all';
  if (['installed', 'available', 'all'].includes(args[0] ?? '')) which = args.shift()!;
  if (args.some((a) => !/^mongodb/.test(a))) {
    c.info(
      `(the lab lists MongoDB's packages; ${args.find((a) => !/^mongodb/.test(a))} isn't simulated)`,
    );
    return 1;
  }
  const srv = server(c);
  const wanted = (name: string) =>
    !args.length || args.some((a) => matches(a, { name, version: '', release: '' }));
  let el9 = false;
  if (which !== 'installed') {
    const repos = metadata(c, o);
    if (!repos) return 1;
    el9 = repos.some((r) => r.kind === 'mongodb-el9');
  }
  type Item = { name: string; arch: string; evr: string; repo: string };
  const installed: Item[] =
    which === 'available'
      ? []
      : Object.entries(srv.rpm)
          .filter(([name]) => wanted(name))
          .map(([name, p]) => ({ name, arch: p.arch, evr: p.evr, repo: `@${p.repo}` }));
  const available: Item[] =
    which === 'installed' || !el9
      ? []
      : REPO.newest
          .filter((p) => wanted(p.name) && srv.rpm[p.name]?.evr !== p.evr)
          .map((p) => ({ name: p.name, arch: p.arch, evr: p.evr, repo: REPO.id }));
  if (!args.length)
    c.info("(the image's own packages aren't simulated, so only MongoDB's are listed)");
  if (!installed.length && !available.length) {
    c.err(`Error: No matching Packages to list\n`);
    return 1;
  }
  const byName = (a: Item, b: Item) => (a.name < b.name ? -1 : 1);
  if (sub === 'info') {
    const block = (title: string, items: Item[], here: boolean) => {
      if (!items.length) return;
      c.out(`${title}\n`);
      for (const it of [...items].sort(byName)) {
        const p = findPackage(it.name);
        if (!p) {
          c.info(`(the lab has no details for ${it.name})`);
          continue;
        }
        const kv = (k: string, v: string) => `${k.padEnd(12)} : ${v}\n`;
        const fv = (k: string, v: string) => fill(v, `${k.padEnd(12)} : `, `${''.padEnd(12)} : `);
        c.out(
          kv('Name', p.name) +
            (p.epoch ? kv('Epoch', String(p.epoch)) : '') +
            kv('Version', p.version) +
            kv('Release', p.release) +
            kv('Architecture', p.arch) +
            kv('Size', formatNumber(here ? p.installedSize : p.downloadSize, true)) +
            kv('Source', p.sourceRpm) +
            kv('Repository', here ? '@System' : REPO.id) +
            (here ? kv('From repo', srv.rpm[p.name]!.repo) : '') +
            fv('Summary', p.summary) +
            kv('URL', p.url) +
            fv('License', p.license) +
            fv('Description', p.description) +
            '\n',
        );
      }
    };
    block('Installed Packages', installed, true);
    block('Available Packages', available, false);
    return 0;
  }
  const items = [...installed, ...available];
  const w = calcColumns(
    [
      items.map((i) => i.name.length + 1 + i.arch.length),
      items.map((i) => i.evr.length),
      items.map((i) => i.repo.length),
    ],
    null,
    1,
  );
  const line = (i: Item) =>
    `${`${i.name}.${i.arch}`.padEnd(w[0]!)} ${i.evr.padEnd(w[1]!)} ${i.repo}\n`;
  if (installed.length)
    c.out('Installed Packages\n' + [...installed].sort(byName).map(line).join(''));
  if (available.length)
    c.out('Available Packages\n' + [...available].sort(byName).map(line).join(''));
  return 0;
}
