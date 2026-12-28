import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { docmapEntrySchema, loadDocmap } from '../src/index';

const good = {
  id: 'configure-repository',
  page: 'Install MongoDB Community on Linux',
  url: 'https://www.mongodb.com/docs/v9.0/administration/install-community-linux/',
  anchor: 'configure-the-repository',
  section: 'Configure the repository',
  kind: 'official',
  last_verified: '2026-10-07',
};

const bad = (patch: Record<string, unknown>) => docmapEntrySchema.safeParse({ ...good, ...patch });

describe('9.0 doc map files', () => {
  it('all validate', () => {
    const entries = loadDocmap('9.0');
    expect(entries.length).toBeGreaterThan(0);
    expect(new Set(entries.map((e) => e.file))).toEqual(
      new Set(readdirSync(new URL('../../../content/docmap/9.0/', import.meta.url))),
    );
  });

  it('has unique ids', () => {
    const ids = loadDocmap('9.0').map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('schema rules', () => {
  it('accepts a good entry', () => {
    expect(bad({}).success).toBe(true);
  });

  it('rejects official entries without url or anchor', () => {
    expect(bad({ url: undefined }).success).toBe(false);
    expect(bad({ anchor: undefined }).success).toBe(false);
  });

  it('allows extra entries without url or anchor', () => {
    expect(bad({ kind: 'extra', url: undefined, anchor: undefined }).success).toBe(true);
  });

  it('rejects manual pages without the v9.0 prefix', () => {
    expect(
      bad({ url: 'https://www.mongodb.com/docs/manual/tutorial/deploy-replica-set/' }).success,
    ).toBe(false);
  });

  it('rejects outside-manual pages that carry the v9.0 prefix', () => {
    for (const p of [
      'community-platform-support/',
      'mongodb-versions/',
      'mongodb-shell/connect/',
    ]) {
      expect(bad({ url: `https://www.mongodb.com/docs/v9.0/${p}` }).success).toBe(false);
    }
  });

  it('accepts outside-manual pages without the prefix', () => {
    for (const p of [
      'community-platform-support/',
      'mongodb-versions/',
      'mongodb-shell/connect/',
    ]) {
      expect(bad({ url: `https://www.mongodb.com/docs/${p}` }).success).toBe(true);
    }
  });

  it('rejects query strings', () => {
    expect(bad({ url: `${good.url}?tck=docs` }).success).toBe(false);
  });

  it('rejects anchors with a leading #', () => {
    expect(bad({ anchor: '#configure-the-repository' }).success).toBe(false);
  });

  it('rejects ids that are not kebab-case and dates that are not YYYY-MM-DD', () => {
    expect(bad({ id: 'Configure_Repo' }).success).toBe(false);
    expect(bad({ last_verified: '07/10/2026' }).success).toBe(false);
    expect(bad({ last_verified: '2026-13-40' }).success).toBe(false);
  });

  it('rejects an unknown kind', () => {
    expect(bad({ kind: 'unofficial' }).success).toBe(false);
  });
});
