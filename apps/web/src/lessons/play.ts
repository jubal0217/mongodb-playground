import type { Docmap, Scenario, Step } from '@playground/scenarios';
import { goals, inOrder, scenarios, stepCommands } from '@playground/scenarios';
import type { Playground } from '@playground/sim-core';
import { catchUp, exec, focusServer, prompt } from '@playground/sim-core';
import type { Row } from '../lab/rows';
import { entryOf, rowFrom } from '../lab/rows';

/**
 * What a ```terminal block of a lesson shows. The simulator runs its commands while the site is
 * built, from a lab played up to one of its steps:
 *
 *     ```terminal replica-set
 *     #title: What the block shows
 *     #after: restart
 *     #without: firewall on mongodb1
 *     #server: mongodb0
 *     mongosh --host mongodb1.example.net --port 27017
 *     #only: Error
 *     ```
 *
 * #after plays the lab's steps up to and including that one, and #without leaves one of them out.
 * #server goes to a server, and #wait lets that many seconds pass. #only comes after a command and
 * keeps the lines of its output that have one of the words, which " | " separates.
 */
export interface Terminal {
  title: string;
  /** The server the first command runs on. */
  server: string;
  shown: Shown[];
  /** Where the commands come from: the doc map entries' ids, and what the page shows of them. */
  sources: string[];
  rows: Row[];
}

export type Shown =
  | { kind: 'typed'; prompt: string; text: string }
  | { kind: 'out'; text: string }
  /** Lines that #only left out. */
  | { kind: 'cut' };

/** Tuesday 8 December 2026, 09:00 UTC. Without a fixed time every build would differ. */
const START = Date.UTC(2026, 11, 8, 9, 0, 0) / 1000;

const serverNamed = (sc: Scenario, name: string): number => {
  const k = sc.nodes.findIndex((n) => n.name === name);
  if (k < 0) throw new Error(`${sc.id} has no server "${name}"`);
  return k;
};

const on = (pg: Playground, k: number) => (pg.at === k ? pg : focusServer(pg, k));
const type = (pg: Playground, k: number, line: string) => exec(on(pg, k), line).playground;

const played = new Map<string, Playground>();

/** A lab with its steps done as its panel says, up to and including one of them. */
function playTo(sc: Scenario, docmap: Docmap, after?: string, without: string[] = []): Playground {
  const id = [sc.id, after, ...without].join('\n');
  const known = played.get(id);
  if (known) return known;
  const left = without.map((w) => {
    const [, step, name] = /^(\S+) on (\S+)$/.exec(w) ?? [];
    if (!step) throw new Error(`"${w}" isn't "<step> on <server>"`);
    return { step, server: serverNamed(sc, name!) };
  });
  const all = inOrder(sc);
  const end = after ? all.map((g) => g.step).lastIndexOf(after) + 1 : 0;
  if (after && !end) throw new Error(`${sc.id} has no step "${after}" to do`);
  const todo = all
    .slice(0, end)
    .filter((g) => !left.some((l) => l.step === g.step && l.server === g.server));
  if (todo.length !== end - left.length) throw new Error(`Nothing to leave out: ${without.join()}`);
  let pg = sc.start(docmap, { start: START });
  for (const { step, server } of todo) {
    pg = doStep(
      pg,
      sc.steps.find((s) => s.id === step)!,
      server,
      docmap,
    );
  }
  if (!left.length) {
    const open = goals(sc, pg).find(
      (g) => g.status === 'todo' && todo.some((t) => t.step === g.step && t.server === g.server),
    );
    if (open) throw new Error(`${sc.id}: ${open.step} isn't done after its commands`);
  }
  played.set(id, pg);
  return pg;
}

function doStep(from: Playground, step: Step, server: number, docmap: Docmap): Playground {
  let pg = from;
  for (const { text } of stepCommands(step, docmap, server)) {
    pg = type(pg, server, text);
    if (text.startsWith('mongosh --host')) pg = type(pg, server, 'exit');
    // The prompt keeps the old hostname until a new shell starts.
    if (text.includes('hostnamectl set-hostname')) pg = type(pg, server, 'bash');
  }
  return pg;
}

const DIRECTIVE = /^#(\w+): (.+)$/;

/** Plays the block. Throws when it can't show it, or when a command isn't in the doc map. */
export function playTerminal(scenario: string, body: string, docmap: Docmap): Terminal {
  const sc = scenarios.find((s) => s.id === scenario);
  if (!sc) throw new Error(`No lab "${scenario}"`);
  const lines = body.split('\n').filter(Boolean);
  const setup = { title: '', after: undefined as string | undefined, without: [] as string[] };
  while (/^#(title|after|without):/.test(lines[0] ?? '')) {
    const [, key, value] = DIRECTIVE.exec(lines.shift()!)!;
    if (key === 'without') setup.without.push(value!);
    else setup[key as 'title' | 'after'] = value!;
  }
  if (!setup.title) throw new Error('A terminal block starts with a #title');

  let pg = on(playTo(sc, docmap, setup.after, setup.without), 0);
  const shown: Shown[] = [];
  const rows = new Map<string, Row>();
  const sources = new Set<string>();
  let server: number | undefined;
  /** The output of the last command, until it is known which lines to keep. */
  let output: string[] = [];
  const flush = (only?: string[]) => {
    for (const text of output) {
      if (!only || only.some((word) => text.includes(word))) shown.push({ kind: 'out', text });
      else if (shown.at(-1)?.kind !== 'cut') shown.push({ kind: 'cut' });
    }
    output = [];
  };
  for (const line of lines) {
    const [, key, value] = DIRECTIVE.exec(line) ?? [];
    if (key === 'only') {
      const words = value!.split(' | ');
      const unused = words.find((w) => !output.some((text) => text.includes(w)));
      if (unused) throw new Error(`The output has no "${unused}"`);
      flush(words);
      continue;
    }
    flush();
    if (key === 'server') pg = on(pg, serverNamed(sc, value!));
    else if (key === 'wait') pg = catchUp(pg, pg.start + pg.clock + Number(value));
    else if (line.startsWith('#')) throw new Error(`"${line}" isn't a directive of this block`);
    else {
      const entry = entryOf(docmap, line);
      if (!entry) throw new Error(`"${line}" isn't in the doc map`);
      const row = rowFrom(entry, line);
      rows.set(row.from, row);
      sources.add(entry.id);
      server ??= pg.at!;
      shown.push({ kind: 'typed', prompt: prompt(pg), text: line });
      const result = exec(pg, line);
      const remark = result.output.find((l) => l.kind === 'info');
      if (remark) throw new Error(`The lab says "${remark.text}" about "${line}"`);
      if (result.playground.ask) throw new Error(`"${line}" asks a question`);
      output = result.output.map((l) => l.text.trimEnd());
      pg = result.playground;
    }
  }
  flush();
  if (server === undefined) throw new Error('A terminal block needs a command');
  return {
    title: setup.title,
    server: sc.nodes[server]!.name,
    shown,
    sources: [...sources],
    rows: [...rows.values()],
  };
}
