import type { ProvKind } from '../components/ProvIcon';

/**
 * The part of Markdown the files in content/en use. Anything else stops the build. A lab's file has
 * paragraphs, lists and `code`; a lesson's also has links, tables, notes and named blocks.
 */

export type Inline =
  | string
  | { code: string }
  /** A link, with the kind of source it goes to when that is outside this site. */
  | { to: string; text: Inline[]; from?: ProvKind };
export type TextBlock = { kind: 'p'; text: Inline[] } | { kind: 'list'; items: Inline[][] };
export type Block =
  | TextBlock
  | { kind: 'table'; head: Inline[][]; rows: Inline[][][] }
  /** Lines that start with >. */
  | { kind: 'quote'; text: Inline[] }
  /** Lines between ```: the first word after them, the rest of that line, and what is inside. */
  | { kind: 'fence'; name: string; arg: string; body: string };

const CODE = /(`[^`]+`)/;
const LINK = /(?<!!)\[((?:`[^`]*`|[^\]`])+)\]\(([^()\s]+)\)/g;
/** Markup that isn't read here, or a slip in what is. */
const OTHER = /[*[\]<>#|`\\]|~~|&#?\w+;|(?<!\w)_|_(?!\w)/;
/** What starts a list, or draws a line across the page. */
const STARTS = /^([-+]|\d+[.)]) |^([-=~])\2{2,}$/;

const stop = (why: string, text: string) => new Error(`${why}: "${text.trim().slice(0, 60)}"`);

const withoutCode = (text: string) => text.replace(/`[^`]+`/g, '');

function words(text: string): Inline[] {
  return text
    .split(CODE)
    .filter(Boolean)
    .map((part) => (part.startsWith('`') ? { code: part.slice(1, -1) } : part));
}

function inline(text: string, links: boolean): Inline[] {
  if (OTHER.test(withoutCode(links ? text.replace(LINK, '$1') : text))) {
    throw stop(
      links ? "Markdown that isn't read here" : 'Only paragraphs, lists and code are read here',
      text,
    );
  }
  if (!links) return words(text);
  const parts: Inline[] = [];
  let at = 0;
  for (const link of text.matchAll(LINK)) {
    parts.push(...words(text.slice(at, link.index)), { to: link[2]!, text: words(link[1]!) });
    at = link.index + link[0].length;
  }
  return [...parts, ...words(text.slice(at))];
}

/** Lines that belong together as one. Whatever would start something new there must not be lost. */
function oneLine(text: string): string {
  const lines = text.split('\n').map((l) => l.trim());
  if (lines.some((l) => !l || STARTS.test(l))) {
    throw stop('A list, a line or a new paragraph where only words are read', text);
  }
  return lines.join(' ');
}

function textBlock(source: string, links: boolean): TextBlock {
  if (!source.startsWith('- ')) return { kind: 'p', text: inline(oneLine(source), links) };
  const items = source.split(/\n(?=- )/).map((i) => inline(oneLine(i.slice(2)), links));
  return { kind: 'list', items };
}

const chunks = (source: string) =>
  source
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

/** Paragraphs and lists. */
export const textBlocks = (source: string): TextBlock[] =>
  chunks(source).map((b) => textBlock(b, false));

function table(source: string): Block {
  const [head, line, ...rows] = source.split('\n').map((row) => {
    const cells = /^\|(.+)\|$/.exec(row.trim())?.[1]!.split('|');
    if (!cells) throw stop('A row of a table starts and ends with |', row);
    return cells;
  });
  const wide = head!.length;
  if (!line?.every((c) => /^\s*-+\s*$/.test(c)) || [line, ...rows].some((r) => r.length !== wide)) {
    throw stop('A table with uneven rows, or without a line under its first', source);
  }
  const cells = (row: string[]) => row.map((c) => inline(c.trim(), true));
  return { kind: 'table', head: cells(head!), rows: rows.map(cells) };
}

/** Everything a lesson's section has under its heading. */
export function blocks(source: string): Block[] {
  // A named block can have blank lines, so it is taken out first.
  return source.split(/^(```\w[^\n]*\n[\s\S]*?^```)$/m).flatMap((part): Block[] => {
    const fence = /^```(\w+)[ ]*(.*)\n([\s\S]*)```$/.exec(part);
    if (fence) {
      return [{ kind: 'fence', name: fence[1]!, arg: fence[2]!, body: fence[3]!.trimEnd() }];
    }
    return chunks(part).map((b): Block => {
      if (b.startsWith('|')) return table(b);
      if (b.startsWith('>')) {
        return { kind: 'quote', text: inline(oneLine(b.replace(/^> ?/gm, '')), true) };
      }
      return textBlock(b, true);
    });
  });
}

export type Part = [title: string, body: string];

/** Splits text at its headings of one level, and keeps what comes before the first. */
export function split(source: string, level: number): { before: string; parts: Part[] } {
  const mark = `${'#'.repeat(level)} `;
  const found: [title: string, lines: string[]][] = [['', []]];
  // A line inside a named block can look like a heading.
  let fenced = false;
  for (const line of source.split('\n')) {
    if (line.startsWith('```')) fenced = !fenced;
    if (fenced || !line.startsWith(mark)) {
      found.at(-1)![1].push(line);
      continue;
    }
    const title = line.slice(mark.length).trim();
    if (!title || OTHER.test(title)) throw stop('A heading has words only', line);
    found.push([title, []]);
  }
  if (fenced)
    throw stop('A block that starts with ``` and never ends', found.at(-1)![1].join('\n'));
  const [before, ...parts] = found.map(([title, lines]): Part => [title, lines.join('\n')]);
  return { before: before![1], parts };
}

/** Splits text at its headings of one level: what each is called, and what is under it. */
export function under(source: string, level: number): Part[] {
  const { before, parts } = split(source, level);
  if (before.trim()) throw stop('Text before the first heading', before);
  return parts;
}

/** The words alone, without markup. */
export const plain = (text: readonly Inline[]): string =>
  text
    .map((part) =>
      typeof part === 'string' ? part : 'code' in part ? part.code : plain(part.text),
    )
    .join('');
