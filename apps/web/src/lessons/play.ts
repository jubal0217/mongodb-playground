import type { Docmap, Scenario, Step } from '@playground/scenarios';
import {
  forMongosh,
  goals,
  inOrder,
  scenarios,
  stepCommands,
  triesConnection,
} from '@playground/scenarios';
import type { ExecResult, Playground } from '@playground/sim-core';
import { catchUp, echoOf, exec, focusServer, prompt } from '@playground/sim-core';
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
 * #title, #after and #without come first. #after plays the lab's steps up to and including that
 * one, and #without leaves one of them out. #server goes to a server, #wait lets that many seconds
 * pass, #enter presses Enter, and #password types one at the question for it. #only comes after a
 * command and keeps the lines of its output that have one of the words, which " | " separates.
 */
export interface Terminal {
  title: string;
  /** The server the commands run on. Null when the block goes from one to another. */
  server: string | null;
  shown: Shown[];
  /** Where the commands come from: the doc map entries' ids, and what the page shows of them. */
  sources: string[];
  rows: Row[];
}

export type Shown =
  /** The server the next lines are on, in a block with several. */
  | { kind: 'server'; name: string }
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

/** What the lessons' learner answers when a step asks for a password. */
const PASSWORD = 'a password';

/**
 * A lab with a terminal for each server, as on its page: the prompt a command left behind stays
 * as it is, whatever happens on the servers until the next one.
 */
class Desk {
  constructor(
    public pg: Playground,
    private readonly prompts = new Map<number, string>(),
  ) {}

  copy(): Desk {
    return new Desk(this.pg, new Map(this.prompts));
  }

  goTo(k: number): void {
    if (this.pg.at !== k) this.pg = focusServer(this.pg, k);
    if (!this.prompts.has(k)) this.prompts.set(k, prompt(this.pg));
  }

  prompt(): string {
    const { at } = this.pg;
    return at === null ? prompt(this.pg) : this.prompts.get(at)!;
  }

  type(line: string): ExecResult {
    const from = this.pg.at;
    const result = exec(this.pg, line);
    this.pg = result.playground;
    const { at } = this.pg;
    if (at !== null) this.prompts.set(at, prompt(this.pg));
    // The login is over, as after a restart of the server.
    else if (from !== null) this.prompts.delete(from);
    return result;
  }

  wait(seconds: number): void {
    this.pg = catchUp(this.pg, this.pg.start + this.pg.clock + seconds);
  }

  doStep(step: Step, server: number, docmap: Docmap): void {
    this.goTo(server);
    for (const { text } of stepCommands(step, docmap, server)) {
      if (!forMongosh(text) && this.pg.servers[server]!.mongosh) this.type('exit');
      this.type(text);
      if (echoOf(this.pg.ask) === 'stars') this.type(PASSWORD);
      if (triesConnection(text) && this.pg.servers[server]!.mongosh) this.type('exit');
      // The prompt keeps the old hostname until a new shell starts.
      if (text.includes('hostnamectl set-hostname')) this.type('bash');
    }
  }
}

const played = new Map<string, Desk>();

/** A lab with its steps done as its panel says, up to and including one of them. */
function playTo(sc: Scenario, docmap: Docmap, after?: string, without: string[] = []): Desk {
  const id = [sc.id, after, ...without].join('\n');
  const known = played.get(id);
  if (known) return known.copy();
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
  const desk = new Desk(sc.start(docmap, { start: START }));
  for (const { step, server } of todo) {
    desk.doStep(
      sc.steps.find((s) => s.id === step)!,
      server,
      docmap,
    );
  }
  if (!left.length) {
    const open = goals(sc, desk.pg).find(
      (g) => g.status === 'todo' && todo.some((t) => t.step === g.step && t.server === g.server),
    );
    if (open) throw new Error(`${sc.id}: ${open.step} isn't done after its commands`);
  }
  desk.goTo(0);
  played.set(id, desk);
  return desk.copy();
}

const DIRECTIVE = /^#(\w+)(?:: (.+))?$/;
const FIRST = ['title', 'after', 'without'];

/** Plays the block. Throws when it can't show it, or when a command isn't in the doc map. */
export function playTerminal(scenario: string, body: string, docmap: Docmap): Terminal {
  const sc = scenarios.find((s) => s.id === scenario);
  if (!sc) throw new Error(`No lab "${scenario}"`);
  const lines = body
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [, key, value] = DIRECTIVE.exec(line) ?? [];
      if (!key && line.startsWith('#')) throw new Error(`"${line}" isn't "#name: value"`);
      return { line, key, value };
    });
  const setup: Record<string, string[]> = { title: [], after: [], without: [] };
  while (lines[0]?.key && FIRST.includes(lines[0].key) && lines[0].value) {
    setup[lines[0].key]!.push(lines[0].value);
    lines.shift();
  }
  const [title] = setup.title!;
  if (!title) throw new Error('A terminal block starts with a #title');

  const desk = playTo(sc, docmap, setup.after![0], setup.without);
  const shown: Shown[] = [];
  const rows = new Map<string, Row>();
  const sources = new Set<string>();
  /** The servers in the order the block goes to them, for the lines that say so. */
  const visits: { name: string; at: number }[] = [];
  /** The output of the last command, until it is known which lines to keep. */
  let output: string[] = [];
  const flush = (only?: string[]) => {
    for (const text of output) {
      if (!only || only.some((word) => text.includes(word))) shown.push({ kind: 'out', text });
      else if (shown.at(-1)?.kind !== 'cut') shown.push({ kind: 'cut' });
    }
    output = [];
  };
  const type = (line: string) => {
    const { at } = desk.pg;
    // Between a restart of a server and the next login, the laptop's prompt says where it is.
    const name = at === null ? visits.at(-1)?.name : sc.nodes[at]!.name;
    if (name && visits.at(-1)?.name !== name) visits.push({ name, at: shown.length });
    shown.push({ kind: 'typed', prompt: desk.prompt(), text: line });
    const result = desk.type(line);
    const remark = result.output.find((l) => l.kind === 'info');
    if (remark) throw new Error(`The lab says "${remark.text}" about "${line}"`);
    if (desk.pg.ask && echoOf(desk.pg.ask) !== 'stars')
      throw new Error(`"${line}" asks a question`);
    output = result.output.map((l) => (desk.pg.ask ? l.text : l.text.trimEnd()));
  };
  /** mongosh shows a star for each character, on the row of its question. */
  const answer = (password: string) => {
    if (echoOf(desk.pg.ask) !== 'stars') throw new Error('Nothing asks for a password');
    const row = output.at(-1)?.endsWith(' ') ? output.pop()! : '';
    const stars = row + '*'.repeat(password.length);
    output = [...output, stars, ...desk.type(password).output.map((l) => l.text.trimEnd())];
  };
  for (const { line, key, value } of lines) {
    if (key === 'password' && value) {
      answer(value);
      continue;
    }
    if (key === 'only' && value) {
      const words = value.split(' | ');
      const unused = words.find((w) => !output.some((text) => text.includes(w)));
      if (unused) throw new Error(`The output has no "${unused}"`);
      flush(words);
      continue;
    }
    flush();
    if (key === 'server' && value) desk.goTo(serverNamed(sc, value));
    else if (key === 'wait' && /^[1-9]\d*$/.test(value ?? '')) desk.wait(Number(value));
    else if (key === 'enter' && !value) type('');
    else if (key) throw new Error(`"${line}" isn't a directive, or isn't one for this place`);
    else {
      const entry = entryOf(docmap, line);
      if (!entry) throw new Error(`"${line}" isn't in the doc map`);
      const row = rowFrom(entry, line);
      rows.set(row.from, row);
      sources.add(entry.id);
      type(line);
    }
  }
  flush();
  if (desk.pg.ask) throw new Error('A question for a password needs a #password');
  if (!sources.size) throw new Error('A terminal block needs a command');
  const several = visits.length > 1;
  if (several) {
    for (const { name, at } of visits.reverse()) shown.splice(at, 0, { kind: 'server', name });
  }
  return {
    title,
    server: several ? null : visits[0]!.name,
    shown,
    sources: [...sources],
    rows: [...rows.values()],
  };
}
