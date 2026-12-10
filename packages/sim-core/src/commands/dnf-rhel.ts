import type { Ask, Server } from '../playground';
import type { Row } from '../packages/format';
import {
  COLS,
  formatNumber,
  progressLine,
  rule,
  stepLine,
  summary,
  totalLine,
  txTable,
} from '../packages/format';
import type { RhelPackage } from '../packages/rhel';
import { EXACT, ON_IMAGE_RPMS, RHEL_FILES, findRhel, rhelEvr } from '../packages/rhel';
import type { Call } from '../shell/run';

/**
 * dnf installing RHEL's own packages: the ones the SELinux policy build needs. Some are on the
 * image at 9.8's versions, and the newer builds in the repositories pull upgrades along. The
 * tables, the order of the transaction and the lists after it are those dnf printed for the
 * same request on a copy of the 9.8 image's package set (fixtures/reference/rhel-9.8-dnf).
 */

type DnfAsk = Extract<Ask, { kind: 'dnf' }>;
export interface RhelOpts {
  yes: boolean;
  quiet: boolean;
}

const server = (c: Call): Server => c.s.host as Server;

/** What the server has of a package: the lab's rpm database, else the image's own version. */
export function installedRhel(srv: Server, name: string): { evr: string; arch: string } | null {
  const db = srv.rpm[name];
  if (db) return { evr: db.evr, arch: db.arch };
  return ON_IMAGE_RPMS[name] ?? null;
}

const newest = (name: string) => findRhel(name)!;
const nevra = (p: RhelPackage) => `${p.name}-${rhelEvr(p)}.${p.arch}`;
const oldNevra = (srv: Server, name: string) => {
  const i = installedRhel(srv, name)!;
  return `${name}-${i.evr}.${i.arch}`;
};
const rpmFile = (p: RhelPackage) => `${p.name}-${p.version}-${p.release}.${p.arch}.rpm`;

/** libsolv's answer, as far as these packages go: what to install and what to upgrade. */
export function resolve(
  srv: Server,
  requested: string[],
): { install: string[]; upgrade: string[] } {
  const install = new Set<string>();
  const upgrade = new Set<string>();
  const older = (n: string) => {
    const i = installedRhel(srv, n);
    return i !== null && i.evr !== rhelEvr(newest(n));
  };
  for (const n of requested) {
    if (!installedRhel(srv, n)) install.add(n);
    else if (older(n)) upgrade.add(n);
  }
  for (let changed = true; changed;) {
    changed = false;
    const add = (set: Set<string>, n: string) => {
      if (!set.has(n)) {
        set.add(n);
        changed = true;
      }
    };
    for (const n of [...install, ...upgrade]) {
      for (const r of newest(n).requires) if (!installedRhel(srv, r)) add(install, r);
    }
    for (const [a, b] of EXACT) {
      const moving = (x: string) => install.has(x) || upgrade.has(x);
      if (moving(a) && older(b)) add(upgrade, b);
      if (moving(b) && older(a)) add(upgrade, a);
    }
  }
  return { install: [...install], upgrade: [...upgrade] };
}

export function rhelInstall(c: Call, requested: string[], o: RhelOpts): number {
  const say = (t: string) => void (o.quiet ? undefined : c.out(t));
  const srv = server(c);
  for (const n of requested) {
    if (installedRhel(srv, n)) say(`Package ${oldNevra(srv, n)} is already installed.\n`);
  }
  const { install, upgrade } = resolve(srv, requested);
  say('Dependencies resolved.\n');
  if (!install.length && !upgrade.length) {
    say('Nothing to do.\nComplete!\n');
    return 0;
  }
  if (!o.quiet) {
    const rows = (names: string[]): Row[] =>
      names.map((n) => {
        const p = newest(n);
        return [p.name, p.arch, rhelEvr(p), p.repo, formatNumber(p.downloadSize)];
      });
    const all = [...install, ...upgrade].map(newest);
    c.out(
      txTable([
        ['Installing:', rows(install.filter((n) => requested.includes(n)))],
        ['Upgrading:', rows(upgrade)],
        ['Installing dependencies:', rows(install.filter((n) => !requested.includes(n)))],
      ]) +
        summary([
          ['Install', install.length],
          ['Upgrade', upgrade.length],
        ]) +
        `Total download size: ${formatNumber(all.reduce((a, p) => a + p.downloadSize, 0))}\n` +
        // dnf adds the installed size only when the transaction installs and nothing else.
        (upgrade.length
          ? ''
          : `Installed size: ${formatNumber(all.reduce((a, p) => a + p.installedSize, 0))}\n`),
    );
  }
  const ask: DnfAsk = {
    kind: 'dnf',
    step: 'confirm',
    packages: [...install, ...upgrade],
    requested,
    quiet: o.quiet,
    rhel: true,
  };
  if (!o.yes) {
    c.ctl.ask = { ask, prompt: 'Is this ok [y/N]: ' };
    return 0;
  }
  return rhelDownload(c, ask);
}

/** The order dnf finished the downloads in, recorded; a smaller request keeps the same order. */
const DOWNLOADS = [
  'git',
  'make',
  'git-core-doc',
  'm4',
  'perl-Error',
  'perl-DynaLoader',
  'perl-Git',
  'perl-TermReadKey',
  'perl-lib',
  'policycoreutils-devel',
  'policycoreutils',
  'selinux-policy-devel',
  'selinux-policy',
  'git-core',
  'selinux-policy-targeted',
  'policycoreutils-python-utils',
  'python3-policycoreutils',
];

export function rhelDownload(c: Call, ask: DnfAsk): number {
  const pkgs = DOWNLOADS.filter((n) => ask.packages.includes(n)).map(newest);
  if (!ask.quiet) {
    c.out('Downloading Packages:\n');
    pkgs.forEach((p, k) =>
      c.out(
        progressLine(
          `(${k + 1}/${pkgs.length}): ${rpmFile(p)}`,
          p.downloadSize,
          1,
          p.downloadSize,
        ) + '\n',
      ),
    );
    const total = pkgs.reduce((a, p) => a + p.downloadSize, 0);
    c.out(rule('-') + totalLine(total, 2) + '\n');
  }
  c.s.playground.clock += 2;
  // Red Hat's key is on the image from the start, so nothing asks to import it.
  return rhelTransaction(c, ask);
}

type Step = [
  action: 'Installing' | 'Upgrading' | 'Cleanup' | 'Running scriptlet',
  name: string,
  ver: 'new' | 'old',
];

/** rpm's order for the docs' whole request, recorded. Scriptlet rows share their element's count. */
const ORDER: Step[] = [
  ['Upgrading', 'policycoreutils', 'new'],
  ['Running scriptlet', 'policycoreutils', 'new'],
  ['Upgrading', 'selinux-policy', 'new'],
  ['Running scriptlet', 'selinux-policy', 'new'],
  ['Running scriptlet', 'selinux-policy-targeted', 'new'],
  ['Upgrading', 'selinux-policy-targeted', 'new'],
  ['Running scriptlet', 'selinux-policy-targeted', 'new'],
  ['Installing', 'git-core', 'new'],
  ['Installing', 'make', 'new'],
  ['Installing', 'git-core-doc', 'new'],
  ['Upgrading', 'python3-policycoreutils', 'new'],
  ['Upgrading', 'policycoreutils-python-utils', 'new'],
  ['Installing', 'perl-lib', 'new'],
  ['Installing', 'perl-Error', 'new'],
  ['Installing', 'perl-DynaLoader', 'new'],
  ['Installing', 'perl-TermReadKey', 'new'],
  ['Installing', 'perl-Git', 'new'],
  ['Installing', 'git', 'new'],
  ['Installing', 'm4', 'new'],
  ['Installing', 'policycoreutils-devel', 'new'],
  ['Installing', 'selinux-policy-devel', 'new'],
  ['Running scriptlet', 'selinux-policy-devel', 'new'],
  ['Running scriptlet', 'selinux-policy', 'old'],
  ['Cleanup', 'selinux-policy', 'old'],
  ['Running scriptlet', 'selinux-policy', 'old'],
  ['Cleanup', 'selinux-policy-targeted', 'old'],
  ['Running scriptlet', 'selinux-policy-targeted', 'old'],
  ['Cleanup', 'policycoreutils-python-utils', 'old'],
  ['Cleanup', 'python3-policycoreutils', 'old'],
  ['Running scriptlet', 'policycoreutils', 'old'],
  ['Cleanup', 'policycoreutils', 'old'],
];

/** The order of the Verifying rows, recorded: new packages, then each upgrade new and old. */
const VERIFY: [string, 'new' | 'old'][] = [
  ['make', 'new'],
  ['git', 'new'],
  ['git-core', 'new'],
  ['git-core-doc', 'new'],
  ['m4', 'new'],
  ['perl-DynaLoader', 'new'],
  ['perl-Error', 'new'],
  ['perl-Git', 'new'],
  ['perl-TermReadKey', 'new'],
  ['perl-lib', 'new'],
  ['policycoreutils-devel', 'new'],
  ['selinux-policy-devel', 'new'],
  ['policycoreutils', 'new'],
  ['policycoreutils', 'old'],
  ['selinux-policy', 'new'],
  ['selinux-policy', 'old'],
  ['selinux-policy-targeted', 'new'],
  ['selinux-policy-targeted', 'old'],
  ['policycoreutils-python-utils', 'new'],
  ['policycoreutils-python-utils', 'old'],
  ['python3-policycoreutils', 'new'],
  ['python3-policycoreutils', 'old'],
];

function rhelTransaction(c: Call, ask: DnfAsk): number {
  const say = (t: string) => void (ask.quiet ? undefined : c.out(t));
  const srv = server(c);
  const upgrading = ask.packages.filter((n) => installedRhel(srv, n));
  const label = (name: string, ver: 'new' | 'old') =>
    ver === 'new' ? nevra(newest(name)) : oldNevra(srv, name);
  const inPlan = ([action, name, ver]: Step) =>
    ask.packages.includes(name) &&
    (ver === 'new' || upgrading.includes(name)) &&
    !(action === 'Upgrading' && !upgrading.includes(name)) &&
    !(action === 'Installing' && upgrading.includes(name));
  const steps = ORDER.filter(inPlan);
  const total = ask.packages.length + upgrading.length;
  say(
    'Running transaction check\nTransaction check succeeded.\nRunning transaction test\nTransaction test succeeded.\nRunning transaction\n',
  );
  // selinux-policy-targeted has a %pretrans scriptlet, which runs before anything else.
  if (ask.packages.includes('selinux-policy-targeted')) {
    say(stepLine('Running scriptlet', label('selinux-policy-targeted', 'new'), 1, 1) + '\n');
  }
  say(stepLine('Preparing', '', 1, 1) + '\n');
  let n = 0;
  const seen = new Map<string, number>();
  for (const [action, name, ver] of steps) {
    const key = `${name} ${ver}`;
    if (action !== 'Running scriptlet') seen.set(key, ++n);
    const at = seen.get(key) ?? n + 1;
    say(stepLine(action, label(name, ver), at, total) + '\n');
  }
  // %posttrans scriptlets, after every element.
  if (ask.packages.includes('selinux-policy-targeted')) {
    say(
      stepLine('Running scriptlet', label('selinux-policy-targeted', 'new'), total, total) + '\n',
    );
  }
  if (upgrading.includes('policycoreutils')) {
    say(stepLine('Running scriptlet', label('policycoreutils', 'old'), total, total) + '\n');
  }
  VERIFY.filter(
    ([name, ver]) => ask.packages.includes(name) && (ver === 'new' || upgrading.includes(name)),
  ).forEach(([name, ver], k) => say(stepLine('Verifying', label(name, ver), k + 1, total) + '\n'));
  const list = (title: string, names: string[]) => {
    if (!names.length) return;
    say(`${title}:\n`);
    names
      .map((name) => nevra(newest(name)))
      .sort()
      .forEach((l) => say(`  ${l.padEnd(COLS - 2)}\n`));
  };
  say('\n');
  list('Upgraded', upgrading);
  list(
    'Installed',
    ask.packages.filter((p) => !upgrading.includes(p)),
  );
  say('\nComplete!\n');

  for (const name of ask.packages) {
    const p = newest(name);
    srv.rpm[name] = {
      evr: rhelEvr(p),
      arch: p.arch,
      repo: p.repo,
      reason: ask.requested.includes(name) ? 'user' : 'dependency',
      installedAt: c.s.playground.clock,
    };
    for (const [path, mode, size] of RHEL_FILES[name] ?? []) {
      srv.fs.files[path] = { content: '', owner: 'root', group: 'root', mode, size };
    }
  }
  // Rebuilding the policy in selinux-policy-targeted's scriptlets takes a while.
  c.s.playground.clock += upgrading.includes('selinux-policy-targeted') ? 45 : 8;
  return 0;
}
