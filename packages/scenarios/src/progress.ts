import type { Playground } from '@playground/sim-core';
import type { Docmap, Scenario, Step, Verdict, Where } from './define';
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

/** Whether every step is done, leaving out optional steps and steps to read. */
export const finished = (sc: Scenario, pg: Playground): boolean =>
  goals(sc, pg).every((g) => g.status !== 'todo' || g.optional);

export interface NextHint {
  /** The step it's for, or a question the terminal waits on. */
  step: string;
  /**
   * The server to type on, or null for the laptop, where only a question can wait. When it isn't
   * the one the terminal is on, switch to it first.
   */
  server: number | null;
  text: string;
  /** Lines to type, in order, on that server. */
  type: string[];
}

/**
 * The next thing to do: a question the terminal waits on, else the first step not done, on the
 * first server it isn't done on, in the lab's words, with doc map commands and the lab's own
 * lines around them. With `optional`, optional steps count too. Null when no question waits and
 * every step it counts is done.
 */
export function nextHint(
  sc: Scenario,
  pg: Playground,
  docmap: Docmap,
  opts: { optional?: boolean } = {},
): NextHint | null {
  const waiting = questionHint(pg);
  if (waiting) return waiting;
  for (const st of sc.steps) {
    if (st.read || (st.optional && !opts.optional)) continue;
    for (const k of serversOf(sc, st)) {
      const v = verdict(st, pg, k);
      if (v.ok) continue;
      const h = st.hint!({ pg, server: k, why: v.why, cmd: (id) => commandsOf(docmap, id) });
      return place(pg, k, st.id, h.text, h.type, h.where ?? 'bash');
    }
  }
  return null;
}

/** The hint's lines, after leaving mongosh or starting it, as the step needs. */
function place(
  pg: Playground,
  k: number,
  step: string,
  text: string,
  type: string[],
  where: Where,
): NextHint {
  if (pg.at !== k) text = `On ${pg.servers[k]!.name}: ${text}`;
  const inMongosh = !!pg.servers[k]?.mongosh;
  const opensMongosh = /^mongosh\b/.test(type[0] ?? '');
  if (where === 'bash' && inMongosh) {
    return {
      step,
      server: k,
      text: `Leave mongosh with exit first. ${text}`,
      type: ['exit', ...type],
    };
  }
  if (where === 'mongosh' && !inMongosh && !opensMongosh) {
    return { step, server: k, text: `Start mongosh first. ${text}`, type: ['mongosh', ...type] };
  }
  return { step, server: k, text, type };
}

function questionHint(pg: Playground): NextHint | null {
  const { ask, at } = pg;
  if (!ask) return null;
  if (ask.kind === 'dnf' && ask.step === 'remove') {
    return {
      step: 'answer-dnf',
      server: at,
      text: 'dnf lists what it will remove and waits. Type n to keep the packages: none of the steps removes any.',
      type: ['n'],
    };
  }
  if (ask.kind === 'dnf') {
    return {
      step: 'answer-dnf',
      server: at,
      text:
        ask.step === 'gpg'
          ? "dnf asks whether to import MongoDB's signing key. It's the key from the repository file, so type y."
          : 'dnf lists what it will install and waits. Type y to go ahead.',
      type: ['y'],
    };
  }
  if (ask.kind === 'rm') {
    return {
      step: 'answer-rm',
      server: at,
      text: 'rm is asking before it removes something. Type n to keep it.',
      type: ['n'],
    };
  }
  if (ask.kind === 'overwrite') {
    return {
      step: 'answer-overwrite',
      server: at,
      text: `${ask.prog} is asking before it replaces a file. Type n to keep the file as it is.`,
      type: ['n'],
    };
  }
  if (ask.kind === 'hostkey') {
    return {
      step: 'answer-hostkey',
      server: at,
      text: "ssh asks whether to trust the server's key the first time. Type yes.",
      type: ['yes'],
    };
  }
  return {
    step: 'answer',
    server: at,
    text: 'A password prompt is waiting, and no password works on these servers. Press Enter, then use sudo.',
    type: [''],
  };
}
