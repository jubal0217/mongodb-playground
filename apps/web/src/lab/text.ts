import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * The text of a lab, from content/en/labs/<id>.md. The files use a small part of Markdown:
 * headings, paragraphs, lists and `code`. Anything else stops the build.
 */

export type Inline = string | { code: string };
export type Block = { kind: 'p'; text: Inline[] } | { kind: 'list'; items: Inline[][] };

export interface StepText {
  /** The instruction, or what a step to read says: one sentence. */
  say: Inline[];
  why: Block[];
}

export interface LabText {
  goal: Block[];
  order: Block[];
  /** Where the lab goes against the docs' advice. */
  labOnly: Block[];
  simplified: Block[];
  /** The headline of the finished lab. */
  built: Inline[];
  next: Block[];
  steps: Record<string, StepText>;
}

const SECTIONS = {
  Goal: 'goal',
  'Step order': 'order',
  'Lab only': 'labOnly',
  'Simplified in the lab': 'simplified',
  Built: 'built',
  'Try next': 'next',
} as const;
const OPTIONAL = ['Lab only', 'Try next'];

const inline = (text: string): Inline[] =>
  text
    .split(/(`[^`]+`)/)
    .filter(Boolean)
    .map((part) => (part.startsWith('`') ? { code: part.slice(1, -1) } : part));

export const plain = (text: readonly Inline[]): string =>
  text.map((part) => (typeof part === 'string' ? part : part.code)).join('');

function blocks(source: string): Block[] {
  const parts = source.split(/\n{2,}/).map((b) => b.trim());
  return parts.filter(Boolean).map((b): Block => {
    if (/[*[\]<>#|]|(?<!\w)_|_(?!\w)/.test(b.replace(/`[^`]+`/g, ''))) {
      throw new Error(`Only paragraphs, lists and code are read here: "${b.slice(0, 60)}"`);
    }
    if (!b.startsWith('- ')) return { kind: 'p', text: inline(b.replaceAll('\n', ' ')) };
    const items = b.split(/\n(?=- )/).map((i) => inline(i.slice(2).replace(/\n\s*/g, ' ')));
    return { kind: 'list', items };
  });
}

/** Splits text at its headings of one level: what each is called, and what is under it. */
function under(source: string, level: number): [title: string, body: string][] {
  const parts = source.split(new RegExp(`^${'#'.repeat(level)} (.+)$`, 'm'));
  if (parts[0]!.trim()) throw new Error(`Text before the first heading: "${parts[0]!.trim()}"`);
  return parts.slice(1).flatMap((t, k, all) => (k % 2 ? [] : [[t.trim(), all[k + 1]!]]));
}

function sentence(source: string, where: string): Inline[] {
  const found = blocks(source);
  if (found.length !== 1 || found[0]!.kind !== 'p') throw new Error(`${where} needs one paragraph`);
  return found[0]!.text;
}

/** Reads a lab's file, and throws unless it has text for exactly these steps. */
export function parseLabText(source: string, title: string, steps: readonly string[]): LabText {
  const [[name, body], ...more] = under(source.trim() + '\n', 1) as [[string, string]];
  if (more.length || name !== title) throw new Error(`The file's title must be "${title}"`);
  const sections = new Map(under(body.trim(), 2));
  const text: Partial<LabText> = { labOnly: [], next: [], steps: {} };
  for (const [heading, field] of Object.entries(SECTIONS)) {
    const own = sections.get(heading);
    sections.delete(heading);
    if (own === undefined && OPTIONAL.includes(heading)) continue;
    if (own === undefined) throw new Error(`No section "${heading}"`);
    if (field === 'built') text.built = sentence(own, heading);
    else text[field] = blocks(own);
  }
  for (const [id, own] of under((sections.get('Steps') ?? '').trim(), 3)) {
    const [say, why, ...rest] = own.split(/^#### Why$/m);
    if (!why?.trim() || rest.length) throw new Error(`Step ${id} needs one Why`);
    text.steps![id] = { say: sentence(say!, `Step ${id}`), why: blocks(why) };
  }
  sections.delete('Steps');
  const extra = [
    ...sections.keys(),
    ...Object.keys(text.steps!).filter((id) => !steps.includes(id)),
  ];
  const missing = steps.filter((id) => !text.steps![id]);
  if (extra.length) throw new Error(`Nothing reads ${extra.join(', ')}`);
  if (missing.length) throw new Error(`No text for ${missing.join(', ')}`);
  return text as LabText;
}

/** The repository's content folder, from wherever in the repository the build or a test runs. */
export function contentPath(...parts: string[]): string {
  let dir = process.cwd();
  while (!existsSync(join(dir, 'content/en'))) {
    if (dir === dirname(dir)) throw new Error('No content folder above the working directory');
    dir = dirname(dir);
  }
  return join(dir, 'content', ...parts);
}

export const loadLabText = (id: string, title: string, steps: readonly string[]): LabText =>
  parseLabText(readFileSync(contentPath('en/labs', `${id}.md`), 'utf8'), title, steps);
