import { describe, expect, it } from 'vitest';
import { scenarios } from '@playground/scenarios';
import { plain } from '../content/markdown';
import { DOCMAP } from '../terminal/fakes';
import { rowOf } from './rows';
import { script, stepInfos } from './steps';
import { loadLabText, parseLabText } from './text';

const lab = (id: string) => scenarios.find((s) => s.id === id)!;

describe('the text of a lab', () => {
  const FILE = `# Title

## Goal

One \`code\` goal.

## Step order

First
line.

- a
- b
  c

## Simplified in the lab

None.

## Built

Done.

## Steps

### one

Do it.

#### Why

Because.
`;

  it('reads paragraphs, lists and code', () => {
    const text = parseLabText(FILE, 'Title', ['one']);
    expect(text.goal).toEqual([{ kind: 'p', text: ['One ', { code: 'code' }, ' goal.'] }]);
    expect(text.order).toEqual([
      { kind: 'p', text: ['First line.'] },
      { kind: 'list', items: [['a'], ['b c']] },
    ]);
    expect(text.labOnly).toEqual([]);
    expect(plain(text.goal[0]!.kind === 'p' ? text.goal[0]!.text : [])).toBe('One code goal.');
    expect(text.steps.one).toEqual({
      say: ['Do it.'],
      why: [{ kind: 'p', text: ['Because.'] }],
    });
  });

  it.each([
    ['another title', FILE.replace('# Title', '# Other'), /title must be "Title"/],
    ['a missing section', FILE.replace('## Built\n\nDone.\n', ''), /No section "Built"/],
    ['a section nothing reads', FILE.replace('## Steps', '## More\n\nX\n\n## Steps'), /reads More/],
    ['a step the lab does not have', `${FILE}\n### two\n\nX\n\n#### Why\n\nY\n`, /reads two/],
    ['a step without text', FILE.replace('### one', '### 1'), /reads 1/],
    ['no Why', FILE.replace('#### Why\n\nBecause.', ''), /one needs one Why/],
    ['two instructions', FILE.replace('Do it.', 'Do it.\n\nAgain.'), /one needs one paragraph/],
    ['other Markdown', FILE.replace('Do it.', 'Do *it*.'), /Only paragraphs/],
  ])('stops the build on %s', (_, file, message) => {
    expect(() => parseLabText(file, 'Title', ['one'])).toThrow(message);
  });

  it('stops the build when a step has no text', () => {
    expect(() => parseLabText(FILE, 'Title', ['one', 'two'])).toThrow(/No text for two/);
  });
});

describe('what the panel shows of a lab', () => {
  for (const sc of scenarios) {
    const infos = stepInfos(sc, DOCMAP, loadLabText(sc));

    it(`${sc.id}: numbers the steps the lab needs, and only those`, () => {
      const needed = infos.filter((s) => s.number);
      expect(needed.map((s) => s.number)).toEqual(needed.map((_, k) => k + 1));
      for (const s of infos) {
        const st = sc.steps.find((x) => x.id === s.id)!;
        expect(!!s.number, s.id).toBe(!st.read && !st.optional);
      }
    });

    it(`${sc.id}: every step says where it comes from, with a link unless it is the lab's`, () => {
      for (const s of infos) {
        expect(s.sources.length, s.id).toBeGreaterThan(0);
        for (const src of s.sources) expect(!!src.href, src.name).toBe(src.kind !== 'lab');
      }
    });

    it(`${sc.id}: every step to do has a command on each of its servers, with its source`, () => {
      for (const s of infos.filter((x) => x.number || x.group)) {
        for (const k of s.servers) {
          expect(s.rows[k]!.length, s.id).toBeGreaterThan(0);
          for (const r of s.rows[k]!) expect(r.from, r.text).toBeTruthy();
        }
      }
    });
  }

  it('says what the lab changed, and shows the docs’ own lines', () => {
    const rs = lab('replica-set');
    const infos = stepInfos(rs, DOCMAP, loadLabText(rs));
    const source = (id: string) => infos.find((s) => s.id === id)!.sources[0]!;
    expect(source('replica-set-name')).toMatchObject({
      kind: 'official',
      note: 'The command is written for this lab.',
      quote: expect.stringContaining('replSetName: "rs0"'),
    });
    expect(source('initiate').note).toMatch(/^Adapted: the docs' rs\.initiate\(\) example/);
  });

  it('finds where a hint’s command comes from, whichever member it names', () => {
    expect(rowOf(DOCMAP, 'mongosh --host mongodb2.example.net --port 27017')).toMatchObject({
      kind: 'official',
      from: expect.stringContaining('Troubleshoot Replica Sets'),
    });
    expect(rowOf(DOCMAP, 'make').kind).toBe('official');
    // The command is the lab's own, though the text it writes is the docs'.
    expect(rowOf(DOCMAP, DOCMAP.get('configure-repository')!.method!.command)).toEqual(
      expect.objectContaining({ kind: 'extra', from: 'written for this lab', href: undefined }),
    );
    expect(rowOf(DOCMAP, 'cat /etc/mongod.conf').kind).toBe('extra');
  });

  it('has every command of the lab to copy, one server after the other', () => {
    const [install, rs, user, os] = ['install', 'replica-set', 'create-user', 'os-config'].map(
      (id) => script(lab(id), DOCMAP),
    );
    expect(install).toMatch(/^# Configure the repository\nprintf /);
    expect(rs).toMatch(/^# On mongodb0: Set the server's hostname\n/);
    expect(rs!.match(/^mongosh --host .*\nexit$/gm)).toHaveLength(6);
    const at = (text: string) => rs!.indexOf(text);
    expect(at('# On mongodb0: Restart mongod')).toBeLessThan(at('# On mongodb1: Set the server'));
    expect(rs!.trimEnd()).toMatch(/rs\.status\(\)$/);
    // Commands for the shell come after an exit, and those for mongosh stay in it.
    expect(user).toMatch(
      /\n\/\/ Shut mongod down\ndb\.adminCommand\( { shutdown: 1 } \)\n\nexit\n# Turn on access control\nsudo sed /,
    );
    expect(os).toMatch(
      /\nsudo reboot\n# On your own computer[^\n]*\nssh cloud-user@10\.0\.0\.10\n\n/,
    );
    // A real mongod doesn't need the typo.
    expect(script(lab('mongod-conf'), DOCMAP)).not.toContain('prot');
  });
});
