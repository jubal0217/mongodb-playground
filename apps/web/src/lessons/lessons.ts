import { readdirSync, readFileSync } from 'node:fs';
import type { DocmapEntry } from '@playground/docmap/schema';
import type { Docmap, Scenario } from '@playground/scenarios';
import { scenarios } from '@playground/scenarios';
import { parse } from 'yaml';
import { docmap } from '../content/docmap';
import { contentPath } from '../content/files';
import type { Block, Inline, TextBlock } from '../content/markdown';
import { blocks, plain, under } from '../content/markdown';
import { linkOf } from '../lab/rows';
import type { Terminal } from './play';
import { playTerminal } from './play';

/**
 * The lessons, from content/en/modules/<module>/. A folder has module.md, which names its lab and
 * its lessons in order, and a file for each lesson. docs/content-style.md describes the format. A
 * mistake in a file stops the build.
 */

export interface Module {
  id: string;
  title: string;
  about: TextBlock[];
  lab: Scenario;
  lessons: Lesson[];
}

export interface Lesson {
  id: string;
  href: string;
  title: string;
  /** What it explains, in a sentence, for the lists. */
  summary: Inline[];
  /** Before the first section. */
  intro: TextBlock[];
  sections: Section[];
  /** The docs pages it follows. */
  follows: DocmapEntry[];
  /** Everything it links to, quotes or takes a command from, once each. */
  sources: DocmapEntry[];
  /** The date the least recently checked of its docs sections was last checked. */
  checked: string;
  minutes: number;
}

export interface Section {
  id: string;
  title: string;
  text: TextBlock[];
  /** What goes beside the text. A section has at least one. */
  exhibits: Exhibit[];
}

export const NOTES = ['Docs note', 'Lab only'] as const;

export type Exhibit =
  | Extract<Block, { kind: 'table' }>
  | { kind: 'docs'; entry: DocmapEntry; of: string }
  | { kind: 'terminal'; terminal: Terminal }
  | { kind: 'note'; label: (typeof NOTES)[number]; text: Inline[] }
  /** A drawing, and what it shows in words. */
  | { kind: 'figure'; name: string; text: string };

const WORDS_A_MINUTE = 200;
const PLACE = /^(docs|lesson|lab):(\S+)$/;

export const slug = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

function front(source: string, keys: readonly string[]): [Record<string, unknown>, string] {
  const [, yaml, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source) ?? [];
  if (!yaml) throw new Error('The file starts with a block of settings between --- lines');
  const data = parse(yaml) as Record<string, unknown>;
  const wrong = [
    ...keys.filter((k) => data[k] === undefined).map((k) => `no ${k}`),
    ...Object.keys(data)
      .filter((k) => !keys.includes(k))
      .map((k) => `an unknown ${k}`),
  ];
  if (wrong.length) throw new Error(`The settings have ${wrong.join(', ')}`);
  return [data, body!];
}

const isText = (b: Block): b is TextBlock => b.kind === 'p' || b.kind === 'list';

function textOnly(source: string, what: string): TextBlock[] {
  const found = blocks(source);
  if (!found.length || !found.every(isText)) throw new Error(`${what} is paragraphs and lists`);
  return found;
}

/** What a lesson links to: the id of a page of this site, and its address. */
export type Places = ReadonlyMap<string, string>;

export function parseLesson(
  source: string,
  { id, href, places, docs }: { id: string; href: string; places: Places; docs: Docmap },
): Lesson {
  const [data, body] = front(source, ['summary', 'follows']);
  const sources = new Map<string, DocmapEntry>();
  let words = 0;

  const entry = (key: string): DocmapEntry => {
    const e = docs.get(key);
    if (!e) throw new Error(`No doc map entry "${key}"`);
    sources.set(key, e);
    return e;
  };
  const link = (to: string) => {
    const [, kind, key] = PLACE.exec(to) ?? [];
    if (kind === 'docs') {
      const e = entry(key!);
      const address = linkOf(e);
      if (!address) throw new Error(`"${key}" has no page to link to`);
      return { to: address, from: e.kind };
    }
    const page = kind && places.get(to);
    if (!page) throw new Error(`Nothing to link to at "${to}"`);
    return { to: page };
  };
  const read = (text: readonly Inline[]): Inline[] => {
    words += plain(text).split(/\s+/).length;
    const resolve = (part: Inline): Inline =>
      typeof part === 'object' && 'to' in part
        ? { text: part.text.map(resolve), ...link(part.to) }
        : part;
    return text.map(resolve);
  };
  const readText = (b: TextBlock): TextBlock =>
    b.kind === 'p' ? { kind: 'p', text: read(b.text) } : { kind: 'list', items: b.items.map(read) };

  const exhibit = (b: Exclude<Block, TextBlock>): Exhibit => {
    if (b.kind === 'table')
      return { ...b, head: b.head.map(read), rows: b.rows.map((r) => r.map(read)) };
    if (b.kind === 'quote') {
      const [first, ...rest] = b.text;
      const label = NOTES.find((n) => typeof first === 'string' && first.startsWith(`${n}: `));
      if (!label) throw new Error(`A line with > starts with ${NOTES.join(' or ')}, and a colon`);
      const text = [(first as string).slice(label.length + 2), ...rest];
      return { kind: 'note', label, text: read(text) };
    }
    if (b.name === 'terminal') {
      const terminal = playTerminal(b.arg, b.body, docs);
      for (const s of terminal.sources) entry(s);
      return { kind: 'terminal', terminal };
    }
    if (b.name === 'docs') {
      const e = entry(b.arg);
      if (e.kind !== 'official' || !e.exact) throw new Error(`"${b.arg}" has no text of the docs`);
      return { kind: 'docs', entry: e, of: b.body };
    }
    if (b.name === 'figure')
      return { kind: 'figure', name: b.arg, text: b.body.replaceAll('\n', ' ') };
    throw new Error(`Nothing shows a block named "${b.name}"`);
  };

  const [[title, all], ...more] = under(body.trim() + '\n', 1) as [[string, string]];
  if (more.length) throw new Error('A lesson has one title');
  const at = all.search(/^## /m);
  if (at < 0) throw new Error('A lesson needs sections');
  const summary = read(blocks(String(data.summary)).flatMap((b) => (b.kind === 'p' ? b.text : [])));
  const intro = textOnly(all.slice(0, at), 'What comes before the first section').map(readText);
  const sections = under(all.slice(at), 2).map(([heading, own]): Section => {
    const found = blocks(own);
    const text = found.filter(isText).map(readText);
    const exhibits = found
      .filter((b) => !isText(b))
      .map((b) => exhibit(b as Exclude<Block, TextBlock>));
    if (!text.length || !exhibits.length) {
      throw new Error(`"${heading}" needs text, and something to show beside it`);
    }
    return { id: slug(heading), title: heading, text, exhibits };
  });
  const follows = [data.follows].flat().map((key) => entry(String(key)));
  const checked = [...sources.values()]
    .filter((e) => e.kind === 'official')
    .map((e) => e.last_verified)
    .sort()[0]!;
  const minutes = Math.ceil(words / WORDS_A_MINUTE);
  return {
    id,
    href,
    title: title.trim(),
    summary,
    intro,
    sections,
    follows,
    sources: [...sources.values()],
    checked,
    minutes,
  };
}

const dirs = () =>
  readdirSync(contentPath('en/modules'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

function load(): Module[] {
  const files = dirs().map((id) => {
    const file = (name: string) => readFileSync(contentPath('en/modules', id, name), 'utf8');
    const [data, body] = front(file('module.md'), ['order', 'lab', 'lessons']);
    const lab = scenarios.find((s) => s.id === data.lab);
    if (!lab) throw new Error(`${id}/module.md: no lab "${String(data.lab)}"`);
    const [[title, about]] = under(body.trim() + '\n', 1) as [[string, string]];
    const lessons = data.lessons as string[];
    const unlisted = readdirSync(contentPath('en/modules', id)).filter(
      (f) => f !== 'module.md' && !lessons.includes(f.replace(/\.md$/, '')),
    );
    if (unlisted.length) throw new Error(`${id}/module.md doesn't list ${unlisted.join(', ')}`);
    return { id, order: Number(data.order), title: title.trim(), about, lab, lessons, file };
  });
  files.sort((a, b) => a.order - b.order);
  const hrefOf = (module: string, lesson: string) => `/modules/${module}/${lesson}`;
  const places = new Map([
    ...scenarios.map((s): [string, string] => [`lab:${s.id}`, `/play/${s.id}`]),
    ...files.flatMap((m) =>
      m.lessons.map((l): [string, string] => [`lesson:${m.id}/${l}`, hrefOf(m.id, l)]),
    ),
  ]);
  return files.map(({ id, title, about, lab, lessons, file }) => ({
    id,
    title,
    about: textOnly(about, 'What a module says about itself'),
    lab,
    lessons: lessons.map((l) => {
      try {
        return parseLesson(file(`${l}.md`), { id: l, href: hrefOf(id, l), places, docs: docmap() });
      } catch (e) {
        throw new Error(`content/en/modules/${id}/${l}.md: ${(e as Error).message}`, { cause: e });
      }
    }),
  }));
}

let known: Module[] | undefined;

/** The modules in order, each with its lessons, read and played once a build. */
export const modules = (): Module[] => (known ??= load());

/** The lessons that explain a lab. */
export const lessonsFor = (lab: string): Lesson[] =>
  modules()
    .filter((m) => m.lab.id === lab)
    .flatMap((m) => m.lessons);
