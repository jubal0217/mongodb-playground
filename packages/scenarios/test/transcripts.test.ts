import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scenarios } from '../src';
import { replay } from './helpers';

const dir = new URL('./transcripts/', import.meta.url);

describe('scenario transcripts', () => {
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.txt'))) {
    it(file, () => {
      const text = readFileSync(new URL(file, dir), 'utf8');
      const id = /^#scenario: (\S+)$/m.exec(text)?.[1] ?? '';
      const sc = scenarios.find((s) => s.id === id);
      expect(
        sc,
        `${file} needs a #scenario: line naming one of ${scenarios.map((s) => s.id).join(', ')}`,
      ).toBeDefined();
      const { actual, expected } = replay(text, sc!);
      expect(actual.join('\n')).toBe(expected.join('\n'));
    });
  }
});
