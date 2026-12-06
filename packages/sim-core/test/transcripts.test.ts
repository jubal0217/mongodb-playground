import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { replay } from './transcript';
import { PLAYGROUNDS } from './playgrounds';

const dir = new URL('./transcripts/', import.meta.url);

describe('transcripts', () => {
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.txt'))) {
    it(file, () => {
      const text = readFileSync(new URL(file, dir), 'utf8');
      const name = /^#playground: (\S+)$/m.exec(text)?.[1] ?? '';
      const start = PLAYGROUNDS[name];
      expect(
        start,
        `${file} needs a #playground: line naming one of ${Object.keys(PLAYGROUNDS).join(', ')}`,
      ).toBeDefined();
      const { actual, expected } = replay(text, start!());
      expect(actual.join('\n')).toBe(expected.join('\n'));
    });
  }
});
