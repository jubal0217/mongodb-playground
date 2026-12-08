import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createPlayground } from '../src';
import { GROUP, PASSWD, umaskFor } from '../src/image';
import { START } from './playgrounds';

const dir = new URL('../fixtures/reference/', import.meta.url);
const ref = (name: string) => readFileSync(new URL(name, dir), 'utf8');
const sources = JSON.parse(ref('sources.json')) as {
  'ubi-9.8': { modes: Record<string, string> };
};

describe('reference samples (UBI 9.8)', () => {
  it('keeps the image users in order, adding only the cloud image ones after them', () => {
    expect(PASSWD.startsWith(ref('ubi-9.8/etc-passwd'))).toBe(true);
  });

  it('keeps every image group, with cloud-init adding cloud-user as the only new member', () => {
    const sim = new Map(
      GROUP.trim()
        .split('\n')
        .map((l) => [l.split(':')[0], l.split(':')]),
    );
    for (const line of ref('ubi-9.8/etc-group').trim().split('\n')) {
      const [name, x, gid, members] = line.split(':');
      const got = sim.get(name);
      expect(got?.slice(0, 3), name).toEqual([name, x, gid]);
      const added = got![3]!.split(',').filter((m) => m && !members!.split(',').includes(m));
      expect(
        added.every((m) => m === 'cloud-user'),
        name,
      ).toBe(true);
    }
  });

  it('gives the directories the image modes', () => {
    const fs = createPlayground({ servers: [{ name: 'mongodb0', ip: '10.0.0.10' }], start: START })
      .servers[0]!.fs;
    for (const [path, mode] of Object.entries(sources['ubi-9.8'].modes)) {
      expect(fs.dirs[path]?.mode.toString(8).padStart(4, '0'), path).toBe(mode);
    }
  });

  it('sets the umask the way pam_umask does with these login.defs values', () => {
    expect(ref('ubi-9.8/etc-pam.d-postlogin')).toMatch(/^session\s+optional\s+pam_umask\.so/m);
    expect(ref('ubi-9.8/etc-login.defs.excerpt')).toMatch(/^UMASK\s+022$/m);
    expect(ref('ubi-9.8/etc-login.defs.excerpt')).toMatch(/^USERGROUPS_ENAB yes$/m);
    expect(umaskFor('root')).toBe(0o022);
    expect(umaskFor('cloud-user')).toBe(0o002);
  });
});
