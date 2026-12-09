import { describe, expect, it } from 'vitest';
import { exec } from '../src';
import type { Playground } from '../src';
import { PLAYGROUNDS, START } from './playgrounds';

/** Types each line at the given real time (seconds after START), returning everything printed. */
function typeAt(start: Playground, steps: [number, string][]) {
  let pg = start;
  const out: string[] = [];
  for (const [t, line] of steps) {
    const r = exec(pg, line, START + t);
    pg = r.playground;
    out.push(...r.output.map((o) => o.text));
  }
  return { pg, out };
}

describe('the lab clock with real time', () => {
  it('follows the real time passed in, not a fixed step per command', () => {
    const { pg } = typeAt(PLAYGROUNDS['one-server']!(), [
      [3, 'true'],
      [5, 'true'],
      [65, 'true'],
    ]);
    expect(pg.clock).toBe(65);
  });

  it('shows a long pause in the next Last login line', () => {
    const { out } = typeAt(PLAYGROUNDS.laptop!(), [
      [4, 'ssh -o StrictHostKeyChecking=no cloud-user@10.0.0.10'],
      [30, 'exit'],
      // Ten minutes later.
      [634, 'ssh cloud-user@10.0.0.10'],
    ]);
    expect(out).toContain('Last login: Tue Dec  8 09:00:04 2026 from 10.0.0.1');
  });

  it('keeps time a command takes, and never goes back', () => {
    // root's forced command sleeps 10 seconds, more than the 1 second of real time that passes.
    const { pg } = typeAt(PLAYGROUNDS.laptop!(), [
      [1, 'ssh -o StrictHostKeyChecking=no root@10.0.0.10'],
      [2, 'true'],
    ]);
    expect(pg.clock).toBe(11);
    expect(exec(pg, 'true', START - 50).playground.clock).toBe(11);
  });

  it('moves on a bare Enter too', () => {
    expect(typeAt(PLAYGROUNDS['one-server']!(), [[42, '']]).pg.clock).toBe(42);
  });

  it('keeps the fixed step when no time is passed in', () => {
    const one = exec(PLAYGROUNDS['one-server']!(), 'true').playground;
    expect(exec(one, 'true').playground.clock).toBe(14);
  });
});
