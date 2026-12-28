import { readdirSync } from 'node:fs';
import type { DocmapEntry } from '@playground/docmap/schema';
import type { Docmap, Scenario } from '@playground/scenarios';
import { scenarios } from '@playground/scenarios';
import { parse } from 'yaml';
import { docmap } from '../content/docmap';
import { FIGURES } from '../components/figures';
import { contentPath, readContent } from '../content/files';
import type { Block, Inline, TextBlock } from '../content/markdown';
import { blocks, plain, split, under } from '../content/markdown';
import { linkOf } from '../lab/rows';
import type { Terminal } from './play';
import { playTerminal } from './play';

/**
 * The lessons, from content/en/modules/<module>/. A folder has module.md, which names its labs and
 * its lessons in order, and a file for each lesson, which names the lab it explains. docs/content-style.md describes the format. A
 * mistake in a file stops the build.
 */

export interface Module {
  id: string;
  title: string;
  about: TextBlock[];
  labs: Scenario[];
  lessons: Lesson[];
}

export interface Lesson {
  id: string;
  href: string;
  title: string;
  /** The lab it explains. */
  lab: Scenario;
  /** What it explains, in a sentence, for the lists. */
  summary: Inline[];
  /** Before the first section. */
  intro: TextBlock[];
  sections: Section[];
  /** The docs pages it follows. */
  follows: DocmapEntry[];
  /** Those, and everything else it links to, quotes or takes a command from, once each. */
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
/** Ids the page of a lesson has for itself. */
const PAGE_IDS = ['main', 'h-toc', 'h-sources'];
const PLACE = /^(docs|lesson|lab):(\S+)$/;

export const slug = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** The kinds of values a file's settings can have. */
interface Kinds {
  number: number;
  text: string;
  list: string[];
}
type Settings<S extends Record<string, keyof Kinds>> = { [K in keyof S]: Kinds[S[K]] };

const isKind: Record<keyof Kinds, (v: unknown) => boolean> = {
  number: (v) => typeof v === 'number',
  text: (v) => typeof v === 'string' && !!v.trim(),
  list: (v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string'),
};

/** The settings at the start of a file, checked, and the text after them. */
function front<S extends Record<string, keyof Kinds>>(
  source: string,
  kinds: S,
): [Settings<S>, string] {
  const [, yaml, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source) ?? [];
  if (!yaml) throw new Error('The file starts with a block of settings between --- lines');
  const data = parse(yaml) as Record<string, unknown>;
  const wrong = [
    ...Object.entries(kinds)
      .filter(([k, kind]) => !isKind[kind](data[k]))
      .map(([k, kind]) => `${k} needs a ${kind}`),
    ...Object.keys(data)
      .filter((k) => !(k in kinds))
      .map((k) => `nothing reads ${k}`),
  ];
  if (wrong.length) throw new Error(`Settings: ${wrong.join(', ')}`);
  return [data as Settings<S>, body!];
}

/** A file's one title, and what is under it. */
function titled(body: string): [title: string, rest: string] {
  const parts = under(body, 1);
  if (parts.length !== 1) throw new Error('A file has one title');
  return parts[0]!;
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
  const [data, body] = front(source, { summary: 'text', lab: 'text', follows: 'list' });
  const lab = labNamed(data.lab);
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
      if (NOTES.some((n) => plain(text).includes(`${n}: `))) {
        throw new Error('Two notes need an empty line between them');
      }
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
    if (b.name === 'figure') {
      if (!FIGURES[b.arg]) throw new Error(`No drawing "${b.arg}"`);
      return { kind: 'figure', name: b.arg, text: b.body.replaceAll('\n', ' ') };
    }
    throw new Error(`Nothing shows a block named "${b.name}"`);
  };

  const [title, all] = titled(body);
  const { before, parts } = split(all, 2);
  if (!parts.length) throw new Error('A lesson needs sections');
  const [summary, ...rest] = textOnly(data.summary, 'The summary');
  if (rest.length || summary!.kind !== 'p') throw new Error('The summary is one paragraph');
  const intro = textOnly(before, 'What comes before the first section').map(readText);
  const ids = new Set(PAGE_IDS);
  const sections = parts.map(([heading, own]): Section => {
    const sectionId = slug(heading);
    if (!sectionId || ids.has(sectionId)) {
      throw new Error(`"${heading}" needs a heading of its own, with letters or digits`);
    }
    ids.add(sectionId);
    const found = blocks(own);
    const text = found.filter(isText).map(readText);
    const exhibits = found.filter((b): b is Exclude<Block, TextBlock> => !isText(b)).map(exhibit);
    if (!text.length || !exhibits.length) {
      throw new Error(`"${heading}" needs text, and something to show beside it`);
    }
    return { id: sectionId, title: heading, text, exhibits };
  });
  const follows = data.follows.map((key) => entry(key));
  const other = follows.find((e) => e.kind !== 'official');
  if (other) throw new Error(`A lesson follows pages of the docs, and "${other.id}" isn't one`);
  const checked = [...sources.values()]
    .filter((e) => e.kind === 'official')
    .map((e) => e.last_verified)
    .sort()[0]!;
  const minutes = Math.ceil(words / WORDS_A_MINUTE);
  return {
    id,
    href,
    title,
    lab,
    summary: read(summary!.text),
    intro,
    sections,
    follows,
    sources: [...sources.values()],
    checked,
    minutes,
  };
}

function labNamed(id: string): Scenario {
  const lab = scenarios.find((s) => s.id === id);
  if (!lab) throw new Error(`No lab "${id}"`);
  return lab;
}

/** Says which file a mistake is in. */
function inFile<T>(name: string, read: (source: string) => T): T {
  try {
    return read(readContent('en/modules', name));
  } catch (e) {
    throw new Error(`content/en/modules/${name}: ${(e as Error).message}`, { cause: e });
  }
}

/** Reads a module.md, which has to list every lesson among the files beside it. */
export function parseModule(source: string, files: readonly string[]) {
  const [data, body] = front(source, { order: 'number', labs: 'list', lessons: 'list' });
  const { order, lessons } = data;
  const labs = data.labs.map(labNamed);
  const [title, about] = titled(body);
  const unlisted = files
    .filter((f) => f.endsWith('.md') && f !== 'module.md')
    .filter((f) => !lessons.includes(f.slice(0, -'.md'.length)));
  if (unlisted.length) throw new Error(`It doesn't list ${unlisted.join(', ')}`);
  return { order, title, about: textOnly(about, 'The description'), labs, lessons };
}

function load(): Module[] {
  const folders = readdirSync(contentPath('en/modules'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
  const files = folders.map((id) => ({
    id,
    ...inFile(`${id}/module.md`, (source) =>
      parseModule(source, readdirSync(contentPath('en/modules', id))),
    ),
  }));
  files.sort((a, b) => a.order - b.order);
  const hrefOf = (module: string, lesson: string) => `/modules/${module}/${lesson}`;
  const places = new Map([
    ...scenarios.map((s): [string, string] => [`lab:${s.id}`, `/play/${s.id}`]),
    ...files.flatMap((m) =>
      m.lessons.map((l): [string, string] => [`lesson:${m.id}/${l}`, hrefOf(m.id, l)]),
    ),
  ]);
  return files.map(({ id, title, about, labs, lessons }) => ({
    id,
    title,
    about,
    labs,
    lessons: lessons.map((l) =>
      inFile(`${id}/${l}.md`, (source) => {
        const lesson = parseLesson(source, { id: l, href: hrefOf(id, l), places, docs: docmap() });
        if (!labs.includes(lesson.lab)) {
          throw new Error(`module.md doesn't list its lab, "${lesson.lab.id}"`);
        }
        return lesson;
      }),
    ),
  }));
}

let known: Module[] | undefined;

/** The modules in order, each with its lessons, read and played once a build. */
export const modules = (): Module[] => (known ??= load());

/** The lessons that explain a lab. */
export const lessonsFor = (lab: string): Lesson[] =>
  modules()
    .flatMap((m) => m.lessons)
    .filter((l) => l.lab.id === lab);
