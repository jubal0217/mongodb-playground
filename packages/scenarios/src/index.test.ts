import { describe, expect, it } from 'vitest';
import { scenarios } from './index';

describe('scenarios', () => {
  it('starts empty', () => {
    expect(scenarios).toEqual([]);
  });
});
