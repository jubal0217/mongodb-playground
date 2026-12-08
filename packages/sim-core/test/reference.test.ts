import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createPlayground, exec } from '../src';
import type { ExecResult, Playground } from '../src';
import { GROUP, PASSWD, umaskFor } from '../src/image';
import { PLAYGROUNDS, START } from './playgrounds';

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

/** Runs lines from a start, returning everything printed and the last result. */
function session(start: Playground, lines: string[]) {
  let pg = start;
  let text = '';
  let last: ExecResult | undefined;
  for (const l of lines) {
    last = exec(pg, l);
    pg = last.playground;
    text += last.output.map((o) => o.text).join('\n') + '\n';
  }
  return { text, last: last!, pg };
}

/** A printf-style format as a pattern: each %s, with or without a precision, stands for any text. */
const pattern = (fmt: string) =>
  new RegExp(
    fmt
      .split(/%(?:\.\d+)?s/)
      .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('.+'),
  );

describe('reference samples (OpenSSH, cloud-init, su)', () => {
  const laptop = () => PLAYGROUNDS['laptop-three-servers']!();

  it('prints the usage text from OpenSSH 9.9p1', () => {
    const { text } = session(laptop(), ['ssh']);
    expect(text.trimEnd()).toBe(ref('openssh-9.9p1/ssh-usage.txt').trimEnd());
  });

  it('prints every OpenSSH message it uses in the source format', () => {
    const { text } = session(laptop(), [
      'ssh nosuchname',
      'ssh 10.0.0.99',
      'ssh bob@10.0.0.10',
      'maybe',
      'yes',
      'ssh cloud-user@10.0.0.11',
      'no',
      'ssh cloud-user@10.0.0.10',
      'exit',
    ]);
    const formats = ref('openssh-9.9p1/strings.txt')
      .split('\n')
      .filter((l) => l && !l.startsWith('#'));
    for (const fmt of formats) expect(text, fmt).toMatch(pattern(fmt.trimEnd()));
  });

  it("answers root with cloud-init's forced command: the message, 10 seconds, exit 142", () => {
    const opts = ref('cloud-init-24.4/disable-user-opts.txt');
    const message = /echo '(.*?)';echo;sleep (\d+);exit (\d+)"/.exec(opts)!;
    const said = message[1]!
      .replaceAll('\\"', '"')
      .replace('$USER', 'cloud-user')
      .replace('$DISABLE_USER', 'root');
    const before = session(laptop(), ['ssh root@10.0.0.10']);
    const { text, last, pg } = session(before.pg, ['yes']);
    expect(text).toContain(`${said}\n\n`);
    expect(pg.laptop.shell.status).toBe(Number(message[3]));
    expect(pg.clock - before.pg.clock).toBeGreaterThanOrEqual(Number(message[2]));
    expect(last.playground.at).toBeNull();
  });

  it('asks for a password and fails the way su and PAM word it', () => {
    const [missing, prompt, failure] = ref('su/strings.txt')
      .split('\n')
      .filter((l) => l && !l.startsWith('#'));
    const start = PLAYGROUNDS['one-server']!();
    const asked = session(start, ['su -']);
    expect(asked.text.trimEnd()).toBe(prompt!.trimEnd());
    expect(asked.last.secret).toBe(true);
    expect(session(asked.pg, ['guess']).text).toContain(failure);
    expect(session(start, ['su - nobody2']).text).toMatch(pattern(missing!));
  });
});
