import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createPlayground, exec } from '../src';
import type { Playground } from '../src';

const start = (): Playground =>
  createPlayground({
    servers: [
      { name: 'mongodb0', ip: '10.0.0.10' },
      { name: 'mongodb1', ip: '10.0.0.11' },
    ],
    at: 0,
  });

// Shell-shaped input: the characters bash treats specially, plus words the lab knows.
const piece = fc.oneof(
  fc.constantFrom(
    ' ',
    "'",
    '"',
    '\\',
    '$',
    '|',
    '&',
    ';',
    '<',
    '>',
    '(',
    ')',
    '\n',
    '~',
    '#',
    '{',
    '}',
    '*',
    '=',
    '-',
    '%',
  ),
  fc.constantFrom(
    'echo',
    'printf',
    'cat',
    'tee',
    'cd',
    'sudo',
    'exit',
    'EOF',
    '<<',
    '$(',
    '2>&1',
    '/etc',
    'x',
    '%s',
    '%d',
    '\\n',
  ),
  fc.string({ maxLength: 4 }),
);
const line = fc.array(piece, { maxLength: 12 }).map((a) => a.join(''));
const session = fc.array(line, { maxLength: 8 });

function run(playground: Playground, lines: string[]) {
  const outputs = [];
  for (const l of lines) {
    const r = exec(playground, l);
    outputs.push(r.output, r.notes, r.partial, r.clear);
    playground = r.playground;
  }
  return { playground, outputs };
}

describe('engine properties', () => {
  it('never throws, whatever is typed', () => {
    fc.assert(
      fc.property(session, (lines) => void run(start(), lines)),
      { numRuns: 400 },
    );
  });

  it('gives the same output for the same input', () => {
    fc.assert(
      fc.property(session, (lines) => {
        expect(run(start(), lines)).toEqual(run(start(), lines));
      }),
      { numRuns: 150 },
    );
  });

  it('survives any format and arguments in printf and echo -e', () => {
    const q = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
    fc.assert(
      fc.property(fc.string(), fc.array(fc.string(), { maxLength: 4 }), (fmt, args) => {
        exec(start(), `printf ${q(fmt)} ${args.map(q).join(' ')}`);
        exec(start(), `echo -e ${q(fmt)}`);
      }),
      { numRuns: 400 },
    );
    expect(exec(start(), "printf '\\'").output).toEqual([{ text: '\\', kind: 'out' }]);
  });

  it('leaves the playground it was given unchanged', () => {
    fc.assert(
      fc.property(line, (l) => {
        const before = start();
        const copy = JSON.stringify(before);
        exec(before, l);
        expect(JSON.stringify(before)).toBe(copy);
      }),
      { numRuns: 200 },
    );
  });

  it('keeps the playground plain JSON, so a save reloads the same', () => {
    fc.assert(
      fc.property(session, (lines) => {
        const { playground } = run(start(), lines);
        expect(JSON.parse(JSON.stringify(playground))).toEqual(playground);
      }),
      { numRuns: 150 },
    );
  });
});
