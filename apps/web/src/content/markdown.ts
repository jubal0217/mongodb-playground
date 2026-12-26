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
const LINK = /\[((?:`[^`]*`|[^\]`])+)\]\(([^()\s]+)\)/g;
/** Markup that isn't read here, or a slip in what is. */
const OTHER = /[*[\]<>#|`]|(?<!\w)_|_(?!\w)/;

const stop = (why: string, text: string) => new Error(`${why}: "${text.slice(0, 60)}"`);

function words(text: string): Inline[] {
  return text
    .split(CODE)
    .filter(Boolean)
    .map((part) => (part.startsWith('`') ? { code: part.slice(1, -1) } : part));
}

function inline(text: string, links: boolean): Inline[] {
  const without = links ? text.replace(LINK, '$1') : text;
  if (OTHER.test(without.replace(/`[^`]+`/g, ''))) {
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

const oneLine = (text: string) => text.replace(/\s*\n\s*/g, ' ');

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
  const [head, line, ...rows] = source
    .split('\n')
    .map((row) => /^\|(.+)\|$/.exec(row.trim())?.[1]!.split('|') ?? []);
  const wide = head!.length;
  if (!line?.every((c) => /^\s*-+\s*$/.test(c)) || rows.some((r) => r.length !== wide)) {
    throw stop('A table with uneven rows', source);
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
      if (b.startsWith('> ')) {
        return { kind: 'quote', text: inline(oneLine(b.replace(/^> ?/gm, '')), true) };
      }
      return textBlock(b, true);
    });
  });
}

/** Splits text at its headings of one level: what each is called, and what is under it. */
export function under(source: string, level: number): [title: string, body: string][] {
  const parts = source.split(new RegExp(`^${'#'.repeat(level)} (.+)$`, 'm'));
  if (parts[0]!.trim()) throw stop('Text before the first heading', parts[0]!.trim());
  return parts.slice(1).flatMap((t, k, all) => (k % 2 ? [] : [[t.trim(), all[k + 1]!]]));
}

/** The words alone, without markup. */
export const plain = (text: readonly Inline[]): string =>
  text
    .map((part) =>
      typeof part === 'string' ? part : 'code' in part ? part.code : plain(part.text),
    )
    .join('');
