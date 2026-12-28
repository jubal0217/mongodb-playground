import { loadDocmap } from '@playground/docmap';
import { echoOf, exec, focusServer, prompt } from '@playground/sim-core';
import type { Note, Playground } from '@playground/sim-core';
import type { Docmap, NextHint, Scenario } from '../src';
import { finished, nextHint } from '../src';

export const DOCMAP: Docmap = new Map(loadDocmap('9.0').map((e) => [e.id, e]));

/** Tuesday 8 December 2026, 09:00 UTC. */
export const START = Date.UTC(2026, 11, 8, 9, 0, 0) / 1000;

export const begin = (sc: Scenario): Playground => sc.start(DOCMAP, { start: START });

/** Types a line on a server's terminal, or for ssh on the laptop, where a restart leaves it. */
export const typeOn = (pg: Playground, server: number, line: string): Playground => {
  const there = pg.at === server || (pg.at === null && line.startsWith('ssh '));
  return exec(there ? pg : focusServer(pg, server), line).playground;
};

/** Does what a hint says: what comes first, and its commands unless that changes the hint. */
export function follow(pg: Playground, { first, on, type }: NextHint): Playground {
  // A password has no fixed answer: the learner chooses one.
  if (first?.kind === 'question') return exec(pg, first.type ?? 'secret').playground;
  if (first?.kind === 'server')
    return first.type ? exec(pg, first.type).playground : focusServer(pg, on);
  return [...(first ? [first.type!] : []), ...type].reduce(
    (p, l) => typeOn(echoOf(p.ask) === 'stars' ? exec(p, 'secret').playground : p, on, l),
    pg,
  );
}

/** Types only the first command of a hint, as a learner does who looks at the hint each time. */
export const followOne = (pg: Playground, h: NextHint): Playground =>
  follow(pg, { ...h, type: h.first ? [] : h.type.slice(0, 1) });

/**
 * Follows only the hints until there are none left, or throws after `limit`. Returns the hints.
 * With `one`, it asks for the hint again after each command.
 */
export function walk(
  sc: Scenario,
  opts: { optional?: boolean; limit?: number; from?: Playground; one?: boolean } = {},
): { pg: Playground; hints: NextHint[] } {
  let pg = opts.from ?? begin(sc);
  const hints: NextHint[] = [];
  for (let n = 0; n < (opts.limit ?? 200); n++) {
    const h = nextHint(sc, pg, DOCMAP, { optional: opts.optional });
    if (!h) return { pg, hints };
    hints.push(h);
    pg = (opts.one ? followOne : follow)(pg, h);
  }
  throw new Error(
    `${sc.id}: still not finished after ${hints.length} hints; last: ${JSON.stringify(hints.at(-1))}`,
  );
}

export { finished };

const NOTE = '#note: ';
const HINT = '#hint: ';
const TYPE = '#type: ';
const SERVER = /^#server: (\d+)$/;

/**
 * Replays a scenario transcript, like sim-core's: lines starting with the prompt are typed, the
 * rest is the expected screen. Three kinds of lines between them: `#server: N` switches the
 * terminal to server N, `#note: TEXT` checks the last command left a note with TEXT, and
 * `#hint: TEXT` checks the next hint (for the steps that aren't optional) says TEXT. `#type: TEXT`
 * after a password's stars is what was typed there.
 */
export function replay(text: string, sc: Scenario): { actual: string[]; expected: string[] } {
  const all = text.replace(/\n$/, '').split('\n');
  let h = 0;
  while (all[h]?.startsWith('#') && !SERVER.test(all[h]!)) h++;
  const expected = all.slice(h).map((l) => l.trimEnd());
  const actual: string[] = [];
  let pg = begin(sc);
  // The question or partial line on screen, with the space it ends in, or null after a newline.
  let open: string | null = null;
  let notes: Note[] = [];
  const directives = () => {
    for (;;) {
      const line = expected[actual.length];
      if (line === undefined) return;
      const server = SERVER.exec(line);
      if (server) {
        pg = focusServer(pg, Number(server[1]));
        actual.push(line);
        open = null;
      } else if (line.startsWith(NOTE)) {
        const want = line.slice(NOTE.length);
        actual.push(notes.some((n) => n.text.includes(want)) ? line : `${NOTE}(missing) ${want}`);
      } else if (line.startsWith(HINT)) {
        const want = line.slice(HINT.length);
        const h = nextHint(sc, pg, DOCMAP);
        const got = h ? [h.first?.text, h.text].filter(Boolean).join(' ') : 'none: finished';
        actual.push(got.includes(want) ? line : `${HINT}(got) ${got}`);
      } else return;
    }
  };
  directives();
  for (;;) {
    const at = open !== null ? actual.length - 1 : actual.length;
    const line = expected[at];
    const prefix = (open ?? '') + prompt(pg);
    if (line === undefined || !line.startsWith(prefix.trimEnd())) break;
    let input = line.slice(prefix.length);
    actual[at] = (prefix + input).trimEnd();
    const typed = echoOf(pg.ask) === 'plain' ? undefined : expected[at + 1];
    if (typed?.startsWith(TYPE)) {
      input = typed.slice(TYPE.length);
      actual.push(typed);
    }
    const r = exec(pg, input);
    pg = r.playground;
    for (const l of r.output) actual.push(l.text.trimEnd());
    open = r.partial ? r.output[r.output.length - 1]!.text : null;
    notes = r.notes;
    if (open === null) directives();
  }
  return { actual, expected };
}
