import type { Scenario } from '@playground/scenarios';
import { readContent } from '../content/files';
import type { Inline, TextBlock as Block } from '../content/markdown';
import { textBlocks, under } from '../content/markdown';

/** The text of a lab, from content/en/labs/<id>.md. */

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

function sentence(source: string, where: string): Inline[] {
  const found = textBlocks(source);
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
    else text[field] = textBlocks(own);
  }
  for (const [id, own] of under((sections.get('Steps') ?? '').trim(), 3)) {
    const [say, why, ...rest] = own.split(/^#### Why$/m);
    if (!why?.trim() || rest.length) throw new Error(`Step ${id} needs one Why`);
    text.steps![id] = { say: sentence(say!, `Step ${id}`), why: textBlocks(why) };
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

export const loadLabText = ({ id, title, steps }: Scenario): LabText =>
  parseLabText(
    readContent('en/labs', `${id}.md`),
    title,
    steps.map((s) => s.id),
  );

/** How big a lab is, for the pages that lead to it. */
export const sizeOf = (sc: Scenario): string =>
  `${sc.nodes.length === 1 ? '1 server' : `${sc.nodes.length} servers`}, ${stepsOf(sc)} steps`;

/** How many steps a lab needs. */
export const stepsOf = ({ steps }: Scenario): number =>
  steps.filter((s) => !s.read && !s.optional).length;
