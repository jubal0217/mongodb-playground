import type { Playground, Server } from '@playground/sim-core';
import { queries } from '@playground/sim-core';
import type { Docmap, Scenario, Step, Verdict } from './define';
import { commandsOf, serversOf } from './define';

/** One step on one server. */
export interface Goal {
  step: string;
  title: string;
  server: number;
  status: 'done' | 'todo' | 'read';
  optional: boolean;
  /** Why it isn't done yet, from the step's check. */
  why?: string;
}

const verdict = (st: Step, pg: Playground, k: number): Verdict =>
  st.check ? st.check(pg, k) : { ok: true };

export function goals(sc: Scenario, pg: Playground): Goal[] {
  return sc.steps.flatMap((st) =>
    serversOf(sc, st).map((k): Goal => {
      const base = { step: st.id, title: st.title, server: k, optional: !!st.optional };
      if (st.read) return { ...base, status: 'read' };
      const v = verdict(st, pg, k);
      return v.ok ? { ...base, status: 'done' } : { ...base, status: 'todo', why: v.why };
    }),
  );
}

const required = (g: Goal) => g.status === 'todo' && !g.optional;

/** Whether every step is done, leaving out optional steps and steps to read. */
export const finished = (sc: Scenario, pg: Playground, all = goals(sc, pg)): boolean =>
  !all.some(required);

/**
 * The next step, and the server to do it on. Steps go in order, but one server's before the
 * next server's, up to a step that needs them all ready (`together`) or that is for other
 * servers. The server the terminal is on goes first, if it has something left to do.
 */
export function nextGoal(
  sc: Scenario,
  pg: Playground,
  opts: { optional?: boolean } = {},
  all = goals(sc, pg),
): Goal | null {
  const todo = all.filter((g) => (opts.optional ? g.status === 'todo' : required(g)));
  if (!todo.length) return null;
  const stage = stages(sc);
  const first = Math.min(...todo.map((g) => stage.get(g.step)!));
  const now = todo.filter((g) => stage.get(g.step) === first);
  const server = now.some((g) => g.server === pg.at)
    ? pg.at
    : Math.min(...now.map((g) => g.server));
  return now.find((g) => g.server === server)!;
}

/** Each step's stage: the steps of one stage are for the same servers, and done one server at a time. */
function stages(sc: Scenario): Map<string, number> {
  const of = new Map<string, number>();
  let stage = 0;
  let before: string | null = null;
  for (const st of sc.steps) {
    const servers = serversOf(sc, st).join();
    if (st.together || (before !== null && servers !== before)) stage++;
    of.set(st.id, stage);
    before = servers;
  }
  return of;
}

/** Every goal the lab needs, in the order the next steps come when nothing goes wrong. */
export function inOrder(sc: Scenario): { step: string; server: number }[] {
  const stage = stages(sc);
  return sc.steps
    .filter((st) => !st.read && !st.optional)
    .flatMap((st, k) => serversOf(sc, st).map((server) => ({ step: st.id, server, k })))
    .sort((a, b) => stage.get(a.step)! - stage.get(b.step)! || a.server - b.server || a.k - b.k)
    .map(({ step, server }) => ({ step, server }));
}

/** What comes before the step's own commands: an answer the terminal waits for, or a move. */
export interface First {
  kind: 'question' | 'server' | 'exit' | 'mongosh';
  text: string;
  /** The answer, or the command to type for it. Null when typing isn't what it takes. */
  type: string | null;
}

export interface NextHint {
  step: string;
  /** The step's server. */
  server: number;
  /** The server to type on: another one when a mistake has to be put right there. */
  on: number;
  first: First | null;
  /** The step's own hint, in the lab's words. */
  text: string;
  /** The commands still to type there, in order. They come after `first`. */
  type: string[];
}

/**
 * The next thing to do: the next goal's hint, and what comes before it. With `optional`, optional
 * steps count too. Null when every step it counts is done.
 */
export function nextHint(
  sc: Scenario,
  pg: Playground,
  docmap: Docmap,
  opts: { optional?: boolean } = {},
  all = goals(sc, pg),
): NextHint | null {
  const goal = nextGoal(sc, pg, opts, all);
  if (!goal) return null;
  const { step, server, why = '' } = goal;
  const st = sc.steps.find((s) => s.id === step)!;
  const h = st.hint!({ pg, server, why, cmd: (id) => commandsOf(docmap, id) });
  const on = h.on ?? server;
  const first = question(pg) ?? elsewhere(pg, on) ?? mongosh(pg, on, h.where === 'mongosh', h.type);
  // The session is in that database already.
  const there = h.type.length > 1 && h.type[0] === `use ${pg.servers[on]!.mongosh?.db}`;
  return { step, server, on, first, text: h.text, type: there ? h.type.slice(1) : h.type };
}

/** How to open mongosh on a server: with the port when its mongod has another one. */
export function openMongosh(sv: Server): string {
  const port = queries.mongodOptions(sv)?.['net.port'] ?? '27017';
  return port === '27017' ? 'mongosh' : `mongosh --port ${port}`;
}

/** What to type goes on a server the terminal isn't on. */
function elsewhere(pg: Playground, server: number): First | null {
  const { name, ip } = pg.servers[server]!;
  if (pg.at === server) return null;
  if (pg.at === null) {
    return {
      kind: 'server',
      text: `This is your laptop, outside the lab. Log in to ${name} again, or click its card above the terminal:`,
      type: `ssh cloud-user@${ip}`,
    };
  }
  return {
    kind: 'server',
    text: `Go to ${name}: click its card above the terminal.`,
    type: null,
  };
}

/**
 * A bash command needs mongosh closed on that server. A mongosh command needs it open, and
 * connected to that server's own mongod.
 */
function mongosh(pg: Playground, server: number, wanted: boolean, type: string[]): First | null {
  if (!type.length) return null;
  const open = !!pg.servers[server]!.mongosh;
  if (open && (!wanted || !queries.mongoshAtHome(pg, server))) {
    const why = wanted ? 'it is connected to another server' : 'the next command is for the shell';
    return { kind: 'exit', text: `Leave mongosh: ${why}.`, type: 'exit' };
  }
  if (!open && wanted) {
    return {
      kind: 'mongosh',
      text: 'Start mongosh, since this command runs in it.',
      type: openMongosh(pg.servers[server]!),
    };
  }
  return null;
}

/** What the terminal waits for: an answer, or the rest of a command that isn't finished. */
export function question(pg: Playground): First | null {
  const { ask, pending, at } = pg;
  const asks = (text: string, type: string): First => ({ kind: 'question', text, type });
  if (ask?.kind === 'dnf') {
    if (ask.step === 'remove') {
      return asks(
        'dnf lists what it will remove and waits. Type n to keep the packages: none of the steps removes any.',
        'n',
      );
    }
    return asks(
      ask.step === 'gpg'
        ? "dnf asks whether to import MongoDB's signing key. It's the key from the repository file, so type y."
        : 'dnf lists what it will install and waits. Type y to go ahead.',
      'y',
    );
  }
  if (ask?.kind === 'rm') {
    return asks('rm is asking before it removes something. Type n to keep it.', 'n');
  }
  if (ask?.kind === 'overwrite') {
    return asks(
      `${ask.prog} is asking before it replaces a file. Type n to keep the file as it is.`,
      'n',
    );
  }
  if (ask?.kind === 'hostkey') {
    return asks("ssh asks whether to trust the server's key the first time. Type yes.", 'yes');
  }
  if (ask?.kind === 'login') {
    return {
      kind: 'question',
      text: 'mongosh asks for the password you chose for this user. Type it: the terminal shows a star for each character.',
      type: null,
    };
  }
  if (ask?.kind === 'passwordPrompt') {
    return {
      kind: 'question',
      text: /\bauth\(/.test(ask.src)
        ? 'mongosh asks for the password you chose for this user. Type it: the terminal shows a star for each character.'
        : "Choose a password for the user and type it. Don't use one you have elsewhere. The lab keeps only a scrambled form of it, as MongoDB does.",
      type: null,
    };
  }
  if (ask) {
    return asks(
      'A password prompt is waiting, and no password works on these servers. Press Enter, then use sudo.',
      '',
    );
  }
  if (pending || (at !== null && pg.servers[at]!.mongosh?.pending)) {
    return {
      kind: 'question',
      text: "The last command isn't finished, so the terminal waits for the rest of it. Type it, or press Ctrl+C to drop the command.",
      type: null,
    };
  }
  return null;
}
