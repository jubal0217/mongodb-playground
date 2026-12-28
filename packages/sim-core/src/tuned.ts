import upstream from '../../../content/upstream/tuned.json';
import { children, readFile, writeFile } from './fs';
import { BEFORE_TUNED } from './image';
import { writeSetting } from './kernel';
import type { Server } from './playground';

/**
 * TuneD 2.27, RHEL 9.8's version, as far as its profiles reach what the lab has: huge pages, dirty
 * pages, kernel settings and the disk's read-ahead. Each profile puts back what the one before it
 * changed. Checked against fixtures/reference/rhel-9.8-os-config/tuned.txt and TuneD's source.
 */
export interface TunedState {
  /** The active profiles, in the order given. None after `tuned-adm off`. */
  profiles: string[];
  /** What each setting was before a profile changed it, by path. */
  before: Record<string, string>;
}

/** The profiles in the package, with their summaries. The lab has the files of two of them. */
export const PACKAGED = new Map(upstream.profiles as [string, string][]);

const DIRS = ['/etc/tuned', '/usr/lib/tuned'];

export const tunedState = (sv: Server): TunedState =>
  sv.tuned ?? { profiles: ['virtual-guest'], before: BEFORE_TUNED };

/** A profile's file: one in /etc/tuned hides the package's of the same name. */
function profileFile(sv: Server, name: string): { path: string; text: string } | null {
  for (const dir of DIRS) {
    const path = `${dir}/${name}/tuned.conf`;
    const f = readFile(sv, path, 'root');
    if ('content' in f) return { path, text: f.content };
  }
  return null;
}

/** Every profile a server has, by name, with its summary. */
export function profileList(sv: Server): [string, string][] {
  const own = DIRS.flatMap((dir) => children(sv, dir)).filter((name) => profileFile(sv, name));
  return [...new Set([...PACKAGED.keys(), ...own])].sort().map((name) => {
    const file = profileFile(sv, name);
    const summary = file ? /^\s*summary\s*=\s*(.*)$/m.exec(file.text)?.[1] : PACKAGED.get(name);
    return [name, summary ?? ''];
  });
}

type Sections = Map<string, Map<string, string>>;

/** The profile and those it includes, later ones last. Or why TuneD can't load it. */
function load(sv: Server, name: string): Sections | { error: string } | { missing: string } {
  const file = profileFile(sv, name);
  if (!file) {
    return PACKAGED.has(name)
      ? { missing: name }
      : { error: `Cannot find profile '${name}' in '['/etc/tuned', '/usr/lib/tuned']'.` };
  }
  const own: Sections = new Map();
  let section: Map<string, string> | null = null;
  for (const [k, raw] of file.text.split('\n').entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const head = /^\[(.+)\]$/.exec(line)?.[1];
    if (head !== undefined) {
      section = own.get(head) ?? new Map<string, string>();
      own.set(head, section);
      continue;
    }
    if (!section) {
      return {
        error: `("Cannot parse '${file.path}'.", File contains no section headers.\nfile: '${file.path}', line: ${k + 1}\n'${line}\\n')`,
      };
    }
    // `=>` sets a value only where it is higher than the one there: the > stays with the value.
    const [, key, value] = /^([^=]+?)\s*=\s*(.*)$/.exec(line) ?? [];
    if (!key) {
      return {
        error: `("Cannot parse '${file.path}'.", Source contains parsing errors: '${file.path}'\n\t[line ${String(k + 1).padStart(2)}]: '${line}\\n')`,
      };
    }
    section.set(key, value!);
  }
  const all: Sections = new Map();
  const merge = (from: Sections) => {
    for (const [title, entries] of from)
      all.set(title, new Map([...(all.get(title) ?? []), ...entries]));
  };
  for (const base of (own.get('main')?.get('include') ?? '').split(/\s*[,;]\s*/).filter(Boolean)) {
    const r = load(sv, base);
    if (!(r instanceof Map)) return r;
    merge(r);
  }
  merge(own);
  return all;
}

const THP = '/sys/kernel/mm/transparent_hugepage';

/** What a section sets, as paths the kernel has with their values. */
function settingsOf(title: string, entries: Map<string, string>): [string, string][] {
  // A section for another processor. The lab's servers are x86_64.
  if (/aarch64|ppc|s390/.test(entries.get('uname_regex') ?? '')) return [];
  const type = entries.get('type') ?? title;
  return [...entries].flatMap(([key, value]): [string, string][] => {
    switch (type) {
      case 'sysctl':
        return [[`/proc/sys/${key.replaceAll('.', '/')}`, value]];
      case 'sysfs':
        return [[key, value]];
      case 'disk': {
        // KiB, or 512-byte sectors with an s after the number.
        const [, n, unit] = /^(>?\d+)\s*(s?)/.exec(value) ?? [];
        if (key !== 'readahead' || !n) return [];
        return [
          ['/sys/block/vda/queue/read_ahead_kb', unit ? String(Math.floor(Number(n) / 2)) : n],
        ];
      }
      case 'vm': {
        if (/^transparent_hugepages?$/.test(key)) return [[`${THP}/enabled`, value]];
        if (key === 'transparent_hugepage.defrag') return [[`${THP}/defrag`, value]];
        const [, kind] = /^(dirty|dirty_background)_(?:bytes|ratio)$/.exec(key) ?? [];
        const percent = /^(\d+)%?$/.exec(value)?.[1];
        return kind && percent ? [[`/proc/sys/vm/${kind}_ratio`, percent]] : [];
      }
      default:
        return [];
    }
  });
}

/** What a profile sets, by path, a value with > as it is in the file. Null when it can't load. */
export function profileSettings(sv: Server, name: string): Record<string, string> | null {
  const sections = load(sv, name);
  if (!(sections instanceof Map)) return null;
  return Object.fromEntries(
    [...sections].flatMap(([title, entries]) => settingsOf(title, entries)),
  );
}

const put = (sv: Server, path: string, value: string) => {
  if (path in sv.fs.files) writeFile(sv, path, value, false, 'root');
};

/** Settings from sysctl's own files, which TuneD and the boot both apply. A later one wins. */
export function applySysctlFiles(sv: Server): void {
  const dir = '/etc/sysctl.d';
  const files = children(sv, dir)
    .filter((n) => n.endsWith('.conf'))
    .sort()
    .map((n) => `${dir}/${n}`);
  for (const file of new Set([...files, '/etc/sysctl.conf'])) {
    const f = readFile(sv, file, 'root');
    if ('error' in f) continue;
    for (const line of f.content.split('\n')) {
      const [, key, value] = /^\s*-?([\w.*/-]+)\s*=\s*(.*?)\s*$/.exec(line) ?? [];
      if (key) put(sv, `/proc/sys/${key.replaceAll('.', '/')}`, value!);
    }
  }
}

/**
 * Switches to profiles, or to none. Puts back what the ones before changed, sets their own, and
 * applies sysctl's files again, so that those win (reapply_sysctl in tuned-main.conf).
 */
export function switchProfile(
  sv: Server,
  names: string[],
): { error: string } | { missing: string } | null {
  const wanted: [string, string][] = [];
  for (const name of names) {
    if (!profileFile(sv, name) && !PACKAGED.has(name))
      return { error: `Requested profile '${name}' doesn't exist.` };
    const sections = load(sv, name);
    if (!(sections instanceof Map)) {
      return 'missing' in sections
        ? sections
        : { error: `Cannot load profile(s) '${names.join(' ')}': ${sections.error}` };
    }
    for (const [title, entries] of sections) wanted.push(...settingsOf(title, entries));
  }
  for (const [path, value] of Object.entries(tunedState(sv).before)) put(sv, path, value);
  const before: Record<string, string> = {};
  for (const [path, given] of wanted) {
    const f = sv.fs.files[path];
    if (!f) continue;
    const now = /\[(.+?)\]/.exec(f.content)?.[1] ?? f.content.trim();
    const value = given.startsWith('>')
      ? String(Math.max(Number(now), Number(given.slice(1))))
      : given;
    const written = writeSetting(path, value);
    if (written === null || written === 'Invalid argument') continue;
    before[path] ??= `${now}\n`;
    put(sv, path, value);
  }
  const main = readFile(sv, '/etc/tuned/tuned-main.conf', 'root');
  if (!('content' in main) || !/^\s*reapply_sysctl\s*=\s*(0|false)/m.test(main.content))
    applySysctlFiles(sv);
  sv.tuned = { profiles: names, before };
  const save = (name: string, text: string) =>
    writeFile(sv, `/etc/tuned/${name}`, text, false, 'root');
  save('active_profile', names.length ? `${names.join(' ')}\n` : '');
  save('profile_mode', 'manual\n');
  return null;
}
