import { exec, prompt } from '../src';
import type { Playground } from '../src';

export interface Replay {
  /** The screen the sim produced, line by line, with expected notes kept in place. */
  actual: string[];
  /** The transcript as written, minus its header. */
  expected: string[];
}

const NOTE = '#note: ';

/**
 * Replays a transcript: the exact text a terminal shows, prompts included. Each line that starts
 * with the sim's current prompt is input; everything up to the next prompt is the expected output.
 * `#note: TEXT` lines check that the command before them produced a lab note containing TEXT.
 * Header lines at the top start with `#`. Trailing spaces don't count.
 */
export function replay(text: string, start: Playground): Replay {
  const all = text.replace(/\n$/, '').split('\n');
  let h = 0;
  while (all[h]?.startsWith('#')) h++;
  const expected = all.slice(h).map((l) => l.trimEnd());
  const actual: string[] = [];
  let playground = start;
  let open = false;
  for (;;) {
    // After output with no final newline, the prompt shares that line.
    const at = open ? actual.length - 1 : actual.length;
    const line = expected[at];
    const prefix = (open ? actual[at]! : '') + prompt(playground);
    if (line === undefined || !line.startsWith(prefix.trimEnd())) break;
    const input = line.slice(prefix.length);
    actual[at] = (prefix + input).trimEnd();
    if (at === expected.length - 1 && !input) break;
    const r = exec(playground, input);
    playground = r.playground;
    for (const l of r.output) actual.push(l.text.trimEnd());
    open = r.partial;
    while (expected[actual.length]?.startsWith(NOTE)) {
      const want = expected[actual.length]!.slice(NOTE.length);
      actual.push(
        r.notes.some((n) => n.text.includes(want)) ? `${NOTE}${want}` : `${NOTE}(missing) ${want}`,
      );
    }
  }
  return { actual, expected };
}
