import type { Playground } from '@playground/sim-core';
import type { Docmap, Scenario, Step, Verdict, Where } from './define';
import { commandsOf, serversOf } from './define';

/** One step on one server, as the steps panel shows it. */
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

/** Every step on every server it applies to, in order, with where each one stands. */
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

/** Whether every step that isn't optional is done. */
export const finished = (sc: Scenario, pg: Playground): boolean =>
  goals(sc, pg).every((g) => g.status !== 'todo' || g.optional);

export interface NextHint {
  /** The step it's for, or a question the terminal waits on. */
  step: string;
  /** The server to type on. When it isn't the one the terminal is on, switch to it first. */
  server: number;
  text: string;
  /** Lines to type, in order, on that server. */
  type: string[];
}

/**
 * The next thing to do: the first step not done, on the first server it isn't done on, in the
 * lab's words with the commands from the doc map. With `optional`, optional steps count too.
 * Null when the scenario is finished.
 */
export function nextHint(
  sc: Scenario,
  pg: Playground,
  docmap: Docmap,
  opts: { optional?: boolean } = {},
): NextHint | null {
  const here = pg.at ?? 0;
  const waiting = questionHint(pg, here);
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
  // A hint for another server than the one the terminal is on says which.
  if ((pg.at ?? 0) !== k) text = `On ${pg.servers[k]!.name}: ${text}`;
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

/** A question the terminal is waiting on comes before any step. */
function questionHint(pg: Playground, k: number): NextHint | null {
  const ask = pg.ask;
  if (!ask) return null;
  if (ask.kind === 'dnf') {
    return {
      step: 'answer-dnf',
      server: k,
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
      server: k,
      text: 'rm is asking before it removes the file. Type n to keep it.',
      type: ['n'],
    };
  }
  if (ask.kind === 'hostkey') {
    return {
      step: 'answer-hostkey',
      server: k,
      text: "ssh asks whether to trust the server's key the first time. Type yes.",
      type: ['yes'],
    };
  }
  return {
    step: 'answer',
    server: k,
    text: 'A password prompt is waiting, and no password works on these servers. Press Enter, then use sudo.',
    type: [''],
  };
}
