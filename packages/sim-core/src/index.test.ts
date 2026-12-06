import { describe, expect, it } from 'vitest';
import { SIM_CORE_VERSION } from './index';

describe('sim-core', () => {
  it('exports its version', () => {
    expect(SIM_CORE_VERSION).toBe('0.0.0');
  });
});
