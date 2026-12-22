import type { Server } from '../playground';
import type { Package } from '../packages/catalog';
import { findPackage, nevra } from '../packages/catalog';
import { ON_IMAGE_RPMS, findRhel } from '../packages/rhel';
import type { Cmd } from '../shell/run';
import { installedRhel } from './dnf-rhel';
import { localeTime } from '../time';

/**
 * rpm 4.16 (RHEL 9) queries: -q, -qa, -qi and -ql, for the MongoDB packages the lab installs.
 * RHEL's packages get only -q and -qa, and only the ones the lab knows (packages/rhel.ts). Asking
 * about any other of the image's few hundred gets a dim line instead of a wrong "not installed".
 */
export const rpm: Cmd = (c) => {
  let all = false;
  let info = false;
  let list = false;
  let query = false;
  const names: string[] = [];
  for (const a of c.argv.slice(1)) {
    if (a === '--all') all = true;
    else if (a === '--info') info = true;
    else if (a === '--list') list = true;
    else if (a === '--query') query = true;
    else if (/^-[qail]+$/.test(a)) {
      query ||= a.includes('q');
      all ||= a.includes('a');
      info ||= a.includes('i');
      list ||= a.includes('l');
    } else if (a.startsWith('-')) {
      c.info(`(rpm ${a} isn't simulated; the lab runs rpm -q, -qa, -qi and -ql)`);
      return 1;
    } else names.push(a);
  }
  if (!query) {
    c.info("(the lab runs rpm's queries: rpm -q, -qa, -qi and -ql)");
    return 1;
  }
  const db = (c.s.host as Server).rpm;
  const installed = Object.keys(db)
    .map((n) => findPackage(n)!)
    .filter(Boolean);
  const show = (p: Package) =>
    c.out(
      info
        ? infoText(p, db[p.name]!.installedAt + c.s.playground.start)
        : list
          ? listText(p)
          : nevra(p) + '\n',
    );

  if (all) {
    const glob = names.map(
      (n) => new RegExp('^' + n.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'),
    );
    for (const p of installed)
      if (!glob.length || glob.some((g) => g.test(p.name) || g.test(nevra(p)))) show(p);
    if (!info && !list) {
      for (const n of new Set([...Object.keys(ON_IMAGE_RPMS), ...Object.keys(db)])) {
        const p = findPackage(n) ? null : installedRhel(c.s.host as Server, n);
        const shown = p ? rhelNevra(n, p) : '';
        if (p && (!glob.length || glob.some((g) => g.test(n) || g.test(shown))))
          c.out(shown + '\n');
      }
    }
    c.info("(the lab's rpm -qa leaves out most of the image's own packages)");
    return 0;
  }
  if (!names.length) {
    c.err('rpm: no arguments given for query\n');
    return 1;
  }
  let missing = 0;
  for (const name of names) {
    const p = installed.find(
      (x) => x.name === name || nevra(x) === name || `${x.name}-${x.version}` === name,
    );
    const rhel =
      findRhel(name) || ON_IMAGE_RPMS[name] ? installedRhel(c.s.host as Server, name) : undefined;
    if (p) show(p);
    else if (rhel && !info && !list) c.out(rhelNevra(name, rhel) + '\n');
    else if (rhel === null) {
      c.out(`package ${name} is not installed\n`);
      missing++;
    } else if (rhel) {
      c.info(`(the lab answers rpm -q for ${name}, not -qi or -ql)`);
    } else if (/^mongodb/.test(name)) {
      c.out(`package ${name} is not installed\n`);
      missing++;
    } else {
      c.info(`(the lab's rpm database has only the packages it installs; ${name} isn't simulated)`);
      missing++;
    }
  }
  // rpm's exit code is the number of names it couldn't find, at most 254.
  return Math.min(missing, 254);
};

/** An RHEL package's name as rpm prints it, without the epoch. */
const rhelNevra = (name: string, p: { evr: string; arch: string }): string =>
  `${name}-${p.evr.replace(/^\d+:/, '')}.${p.arch}`;

const listText = (p: Package): string =>
  p.files.length ? p.files.map((f) => f.path + '\n').join('') : '(contains no files)\n';

/** rpm's --info query format from rpmpopt-4.16.1.3; dates use %c in en_US.UTF-8. */
function infoText(p: Package, installedAt: number): string {
  const row = (label: string, value: string) => `${label.padEnd(12)}: ${value}\n`;
  const sig = p.signed
    ? `RSA/SHA256, ${localeTime(Date.parse(p.signed.at.replace(' UTC', 'Z').replace(' ', 'T')) / 1000)}, Key ID ${p.signed.keyId}`
    : '(none)';
  return (
    row('Name', p.name) +
    (p.epoch ? row('Epoch', String(p.epoch)) : '') +
    row('Version', p.version) +
    row('Release', p.release) +
    row('Architecture', p.arch) +
    row('Install Date', localeTime(installedAt)) +
    row('Group', p.group || 'Unspecified') +
    row('Size', String(p.installedSize)) +
    row('License', p.license) +
    row('Signature', sig) +
    row('Source RPM', p.sourceRpm) +
    row('Build Date', localeTime(p.buildTime)) +
    row('Build Host', p.buildHost) +
    row('Relocations', p.relocations ? p.relocations.join(' ') + ' ' : '(not relocatable)') +
    row('URL', p.url) +
    row('Summary', p.summary) +
    'Description :\n' +
    p.description +
    '\n'
  );
}
