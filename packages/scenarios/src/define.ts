import type { DocmapEntry } from '@playground/docmap/schema';
import type { Playground, ServerSpec } from '@playground/sim-core';

/** Whether a step is done on a server, and if not, a short reason its hint can act on. */
export type Verdict = { ok: true } | { ok: false; why: string };
export const ok: Verdict = { ok: true };
export const no = (why: string): Verdict => ({ ok: false, why });

/** Where a hint's commands are typed: at the bash prompt, or into mongosh. */
export type Where = 'bash' | 'mongosh';

/** The doc map as a scenario reads it: entries by id. */
export type Docmap = ReadonlyMap<string, DocmapEntry>;

/** What a step's hint gets to work with. */
export interface HintContext {
  pg: Playground;
  /** The server the hint is for (an index into the playground's servers). */
  server: number;
  /** The reason the step's check gave. */
  why: string;
  /** The commands a doc map entry shows, one per line typed. */
  cmd(id: string): string[];
}

/** What to tell the learner: our words, and the lines to type. */
export interface Hint {
  text: string;
  type: string[];
  where?: Where;
}

export interface Step {
  id: string;
  /** The step's name in the steps panel, in our words. */
  title: string;
  /** Doc map ids. The first one is the step's link; the rest are what else it follows. */
  docs: readonly string[];
  /** The servers the step applies to. A step for all of them is done when it's done on each. */
  servers?: 'all' | readonly number[];
  /** Something to read: no check, never in the way. */
  read?: boolean;
  /** A step the docs make optional: shown, checked, but not needed to finish. */
  optional?: boolean;
  check?(pg: Playground, server: number): Verdict;
  hint?(ctx: HintContext): Hint;
}

export interface Scenario {
  id: string;
  title: string;
  version: '9.0';
  /** The doc map file the steps come from, in content/docmap/<version>/. */
  docmap: string;
  nodes: readonly ServerSpec[];
  /**
   * The playground the scenario starts from, at `at.start` (seconds since 1970; the web app
   * passes the real time). Commands it types to get there come from the doc map.
   */
  start(docmap: Docmap, at?: { start: number; seed?: number }): Playground;
  steps: readonly Step[];
}

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Checks a scenario's shape once, where it's defined: ids, links, checks and hints. */
export function defineScenario(s: Scenario): Scenario {
  const problems: string[] = [];
  if (!KEBAB.test(s.id)) problems.push(`scenario id "${s.id}" isn't kebab-case`);
  const seen = new Set<string>();
  for (const st of s.steps) {
    if (!KEBAB.test(st.id)) problems.push(`step id "${st.id}" isn't kebab-case`);
    if (seen.has(st.id)) problems.push(`step id "${st.id}" is used twice`);
    seen.add(st.id);
    if (!st.docs.length) problems.push(`step "${st.id}" links to no doc map entry`);
    if (!st.read && (!st.check || !st.hint)) {
      problems.push(`step "${st.id}" needs a check and a hint, or read: true`);
    }
    if (st.read && (st.check || st.optional)) {
      problems.push(`step "${st.id}" is to read, so it has no check and isn't optional`);
    }
    const list = st.servers === 'all' ? [] : (st.servers ?? [0]);
    for (const k of list) {
      if (!s.nodes[k]) problems.push(`step "${st.id}" names server ${k}, which isn't in nodes`);
    }
  }
  if (problems.length) throw new Error(`Scenario ${s.id}:\n  ${problems.join('\n  ')}`);
  return s;
}

/** The servers a step applies to, as indexes. */
export const serversOf = (sc: Scenario, st: Step): number[] =>
  st.servers === 'all' ? sc.nodes.map((_, k) => k) : [...(st.servers ?? [0])];

/** A doc map entry's commands: the lab's method if it has one, else the copied text, by line. */
export function commandsOf(docmap: Docmap, id: string): string[] {
  const e = docmap.get(id);
  if (!e) throw new Error(`no doc map entry "${id}"`);
  const text = e.method?.command ?? e.exact;
  if (!text) throw new Error(`doc map entry "${id}" shows no command`);
  return text.replace(/\n$/, '').split('\n');
}
