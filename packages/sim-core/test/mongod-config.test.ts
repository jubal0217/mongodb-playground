import { describe, expect, it } from 'vitest';
import recorded from '../fixtures/reference/mongod-9.0.9/config-errors.json';
import { readConfig } from '../src/mongod/config';

describe('mongod.conf as mongod 9.0.9 reads it', () => {
  for (const c of recorded.cases.filter((k) => k.exit !== 1)) {
    it(c.name, () => {
      const r = readConfig(c.conf);
      if (c.exit === 0) expect(r).toMatchObject({ ok: true });
      else expect(r).toEqual({ ok: false, stderr: c.stderr, exit: c.exit });
    });
  }
});
