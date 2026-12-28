import type { DocmapEntry } from '@playground/docmap/schema';
import type { Playground, ServerSpec } from '@playground/sim-core';

/** Whether a step is done on a server, and if not, a short reason its hint can act on. */
export type Verdict = { ok: true } | { ok: false; why: string };
export const ok: Verdict = { ok: true };
export const no = (why: string): Verdict => ({ ok: false, why });

export type Where = 'bash' | 'mongosh';

/** The doc map as a scenario reads it: entries by id. */
export type Docmap = ReadonlyMap<string, DocmapEntry>;

export interface HintContext {
  pg: Playground;
  /** The server the hint is for (an index into the playground's servers). */
  server: number;
  /** The reason the step's check gave. */
  why: string;
  /** A doc map entry's commands, as commandsOf gives them. */
  cmd(id: string): string[];
}

/** What to tell the learner: our words, and the commands still to type, in order. */
export interface Hint {
  text: string;
  type: string[];
  where?: Where;
  /** The server to type on, when it isn't the one the hint is for. */
  on?: number;
}

/** A command a step's card shows, and the doc map entry it comes from. */
export interface Command {
  text: string;
  docs: string;
}

export interface Step {
  id: string;
  /** The step's name, in our words. */
  title: string;
  /** Doc map ids. The first one is the step's link; the rest are what else it follows. */
  docs: readonly string[];
  /** The servers the step applies to. A step for all of them is done when it's done on each. */
  servers?: 'all' | readonly number[];
  /**
   * The step needs every server ready: it starts once the steps before it are done on all of them.
   * Without it, all of one server's steps come before the next server's.
   */
  together?: boolean;
  /** Something to read: no check, never in the way. */
  read?: boolean;
  /** A step the docs make optional: shown, checked, but not needed to finish. */
  optional?: boolean;
  /** What a run of optional steps is about, in our words. The panel shows them as one group. */
  group?: string;
  /** A mistake made on purpose, or its repair: nothing to do again on a real server. */
  onPurpose?: boolean;
  /** The commands of the step on a server, when they aren't those of `docs` as they stand. */
  commands?(server: number, cmd: HintContext['cmd']): Command[];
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
   * The playground the scenario starts from, at `at.start` (seconds since 1970). Commands it
   * types to get there come from the doc map.
   */
  start(docmap: Docmap, at?: { start: number; seed?: number }): Playground;
  steps: readonly Step[];
  /** What the finished lab built, read from the servers: the summary's line of proof. */
  proof(pg: Playground): string;
}

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Checks a scenario's shape once, where it's defined, and throws listing every problem: ids,
 * checks, hints, servers, and a doc map id on each step. It doesn't look the doc map ids up.
 */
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
    if (!!st.optional !== !!st.group) {
      problems.push(`step "${st.id}": optional steps have a group, and no other steps do`);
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

export const serversOf = (sc: Scenario, st: Step): number[] =>
  st.servers === 'all' ? sc.nodes.map((_, k) => k) : [...(st.servers ?? [0])];

/**
 * A doc map entry's commands: the lab's method if it has one, else the copied text. A line that
 * ends in a backslash goes on in the next one, so both are one command.
 */
export function commandsOf(docmap: Docmap, id: string): string[] {
  const e = docmap.get(id);
  if (!e) throw new Error(`no doc map entry "${id}"`);
  const text = e.method?.command ?? e.exact;
  if (!text) throw new Error(`doc map entry "${id}" shows no command`);
  return text.replace(/\n$/, '').split(/(?<!\\)\n/);
}

/** Whether a command is typed in mongosh and not in the shell. */
export const forMongosh = (command: string): boolean =>
  /^(?:db|rs|sh)\b|^(?:use|show) \w/.test(command);

/** Whether a command only tests the way to a server, so that mongosh is closed after it. */
export const triesConnection = (command: string): boolean => command.startsWith('mongosh --host');

/** The commands a step's card shows for a server. */
export function stepCommands(st: Step, docmap: Docmap, server: number): Command[] {
  if (st.commands) return st.commands(server, (id) => commandsOf(docmap, id));
  const shown = st.docs.filter((id) => docmap.get(id)?.exact || docmap.get(id)?.method);
  return shown.flatMap((id) => commandsOf(docmap, id).map((text) => ({ text, docs: id })));
}
