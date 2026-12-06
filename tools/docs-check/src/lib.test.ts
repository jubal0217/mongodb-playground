import { describe, expect, it } from 'vitest';
import {
  formatLine,
  formatReport,
  groupByUrl,
  summarize,
  type CheckEntry,
  type CheckResult,
} from './lib';

const a: CheckEntry = { id: 'a', url: 'https://x.test/one/', anchor: 'one' };
const b: CheckEntry = { id: 'b', url: 'https://x.test/two/', anchor: 'two' };
const c: CheckEntry = { id: 'c', url: 'https://x.test/one/', anchor: 'three' };

describe('groupByUrl', () => {
  it('groups entries per url in first-seen order', () => {
    const groups = groupByUrl([a, b, c]);
    expect(groups.map((g) => g.url)).toEqual(['https://x.test/one/', 'https://x.test/two/']);
    expect(groups[0]?.entries.map((e) => e.id)).toEqual(['a', 'c']);
  });

  it('returns nothing for no entries', () => {
    expect(groupByUrl([])).toEqual([]);
  });
});

describe('report formatting', () => {
  const results: CheckResult[] = [
    { entry: a, outcome: { status: 'ok' } },
    { entry: b, outcome: { status: 'missing-anchor' } },
    { entry: c, outcome: { status: 'http', code: 404 } },
  ];

  it('formats one line per outcome', () => {
    expect(formatLine(results[0]!)).toMatch(/^OK\s+a\s+https:\/\/x\.test\/one\/#one$/);
    expect(formatLine(results[1]!)).toMatch(/^MISSING ANCHOR\s+b/);
    expect(formatLine(results[2]!)).toMatch(/^HTTP 404\s+c/);
    expect(formatLine({ entry: a, outcome: { status: 'error', message: 'boom' } })).toContain(
      '(boom)',
    );
  });

  it('summarizes failures into an exit code', () => {
    expect(summarize(results)).toEqual({ total: 3, failed: 2, exitCode: 1 });
    expect(summarize([results[0]!])).toEqual({ total: 1, failed: 0, exitCode: 0 });
  });

  it('builds a full report', () => {
    const report = formatReport(results);
    expect(report.split('\n').length).toBe(5);
    expect(report).toContain('2 of 3 entries failed.');
  });
});
