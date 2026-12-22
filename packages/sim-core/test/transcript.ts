import { exec, prompt } from '../src';
import type { Note, Playground } from '../src';

export interface Replay {
  /** The screen the sim produced, line by line, with expected notes kept in place. */
  actual: string[];
  /** The transcript as written, minus its header. */
  expected: string[];
}

const NOTE = '#note: ';
const TYPE = '#type:';

/**
 * Replays a transcript: the exact text a terminal shows, prompts included. Each line that starts
 * with the sim's current prompt is input; everything up to the next prompt is the expected output.
 * `#note: TEXT` lines check that the command before them produced a lab note containing TEXT.
 * `#type: TEXT` after a password prompt is what was typed there, which the screen doesn't show.
 * Header lines at the top start with `#`. Trailing spaces don't count.
 */
export function replay(text: string, start: Playground): Replay {
  const all = text.replace(/\n$/, '').split('\n');
  let h = 0;
  while (all[h]?.startsWith('#')) h++;
  const expected = all.slice(h).map((l) => l.trimEnd());
  const actual: string[] = [];
  let playground = start;
  // The question or partial line on screen, with the space it ends in, or null after a newline.
  let open: string | null = null;
  // Notes from a command that ended on an open question belong after the line that answers it.
  let notes: Note[] = [];
  const checkNotes = () => {
    while (expected[actual.length]?.startsWith(NOTE)) {
      const want = expected[actual.length]!.slice(NOTE.length);
      actual.push(
        notes.some((n) => n.text.includes(want)) ? `${NOTE}${want}` : `${NOTE}(missing) ${want}`,
      );
    }
  };
  for (;;) {
    // After output with no final newline, the prompt shares that line.
    const at = open !== null ? actual.length - 1 : actual.length;
    const line = expected[at];
    const prefix = (open ?? '') + prompt(playground);
    if (line === undefined || !line.startsWith(prefix.trimEnd())) break;
    let input = line.slice(prefix.length);
    actual[at] = (prefix + input).trimEnd();
    // A password isn't shown on screen; the transcript gives it on a `#type:` line instead.
    const hidden = playground.ask?.kind === 'password' || playground.ask?.kind === 'polkit';
    const typed = hidden ? expected[at + 1] : undefined;
    if (typed?.startsWith(TYPE)) {
      input = typed.slice(TYPE.length).replace(/^ /, '');
      actual.push(typed);
    } else if (at === expected.length - 1 && !input) break;
    if (open !== null) checkNotes();
    const r = exec(playground, input);
    playground = r.playground;
    for (const l of r.output) actual.push(l.text.trimEnd());
    open = r.partial ? r.output[r.output.length - 1]!.text : null;
    notes = r.notes;
    if (open === null) checkNotes();
  }
  return { actual, expected };
}
