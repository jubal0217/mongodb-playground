import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { loadDocmap } from '@playground/docmap';
import { scenarios } from '@playground/scenarios';
import { ExhibitView } from '../components/Exhibits';
import { docmap } from '../content/docmap';
import type { Exhibit } from './lessons';
import { modules, parseLesson } from './lessons';
import type { Terminal } from './play';
import { playTerminal } from './play';

const FILE = `---
summary: One \`line\`.
follows: rs-hostnames
---

# Title

Before the sections.

## What it is

See [the \`oplog\`](docs:replica-set-oplog), [the lab](lab:install) or [more](lesson:a/b).

- one
- two

| Name | Use |
| --- | --- |
| \`a\` | first |

> Docs note: Two pages [disagree](docs:rs-connectivity).
`;
const places = new Map([
  ['lab:install', '/play/install'],
  ['lesson:a/b', '/modules/a/b'],
]);
const read = (file: string) =>
  parseLesson(file, { id: 'x', href: '/modules/a/x', places, docs: docmap() });

describe('a lesson', () => {
  it('has its text and, beside it, what the text is about', () => {
    const lesson = read(FILE);
    expect(lesson).toMatchObject({ title: 'Title', summary: ['One ', { code: 'line' }, '.'] });
    const [section] = lesson.sections;
    expect(section).toMatchObject({ id: 'what-it-is', title: 'What it is' });
    expect(section!.text).toEqual([
      {
        kind: 'p',
        text: [
          'See ',
          {
            to: 'https://www.mongodb.com/docs/v9.0/core/replica-set-oplog/#replica-set-oplog',
            from: 'official',
            text: ['the ', { code: 'oplog' }],
          },
          ', ',
          { to: '/play/install', text: ['the lab'] },
          ' or ',
          { to: '/modules/a/b', text: ['more'] },
          '.',
        ],
      },
      { kind: 'list', items: [['one'], ['two']] },
    ]);
    expect(section!.exhibits.map((x) => x.kind)).toEqual(['table', 'note']);
    expect(section!.exhibits[1]).toMatchObject({ label: 'Docs note' });
  });

  it('lists each source once, and the oldest date one was checked', () => {
    const docs = new Map(docmap());
    docs.set('rs-connectivity', { ...docs.get('rs-connectivity')!, last_verified: '2026-01-02' });
    const lesson = parseLesson(FILE, { id: 'x', href: '/x', places, docs });
    expect(lesson.sources.map((e) => e.id)).toEqual([
      'replica-set-oplog',
      'rs-connectivity',
      'rs-hostnames',
    ]);
    expect(lesson.checked).toBe('2026-01-02');
  });

  const terminal = (...lines: string[]) =>
    FILE.replace('| Name |', ['```terminal install', ...lines, '```', '', '| Name |'].join('\n'));
  it.each([
    ['no settings', FILE.replace(/^---[\s\S]*?---\n/, ''), /starts with a block of settings/],
    ['a setting too few', FILE.replace(/summary.*\n/, ''), /have no summary/],
    ['a setting too many', FILE.replace('follows', 'order: 1\nfollows'), /have an unknown order/],
    ['an unknown source', FILE.replace('docs:rs-conn', 'docs:conn'), /No doc map entry "conn/],
    ['a web address', FILE.replace('lab:install', 'https://example.com'), /Nothing to link to/],
    ['a lesson that is not there', FILE.replace('lesson:a/b', 'lesson:a/c'), /Nothing to link to/],
    ['other Markdown', FILE.replace('Before', '**Before**'), /Markdown that isn't read here/],
    ['uneven rows', FILE.replace('| first |', '| first | x |'), /uneven rows/],
    ['another kind of note', FILE.replace('Docs note:', 'Note:'), /starts with Docs note or/],
    ['a section with nothing beside it', FILE.replace(/\| Name[\s\S]*/, ''), /something to show/],
    ['an unknown block', FILE + '\n```quiz x\ny\n```\n', /Nothing shows a block named "quiz"/],
    ['text the docs do not have', FILE + '\n```docs rs-connectivity\nx\n```\n', /has no text/],
    ['a terminal without a title', terminal('getenforce'), /starts with a #title/],
    ['an unknown command', terminal('#title: x', 'uname -r'), /"uname -r" isn't in the doc map/],
    ['an unknown directive', terminal('#title: x', '#and: y'), /isn't a directive/],
    ['an unknown step', terminal('#title: x', '#after: y', 'getenforce'), /has no step "y"/],
    ['a line that is not there', terminal('#title: x', 'getenforce', '#only: y'), /has no "y"/],
  ])('stops the build on %s', (_, file, message) => {
    expect(() => read(file)).toThrow(message);
  });
});

describe('a terminal block', () => {
  const play = (scenario: string, ...lines: string[]) =>
    playTerminal(scenario, lines.join('\n'), docmap());

  it('leaves out a step on one server only', () => {
    const errors = ['firewall', 'bind-ip'].map((step) => {
      const { shown } = play(
        'replica-set',
        '#title: x',
        '#after: restart',
        `#without: ${step} on mongodb1`,
        'mongosh --host mongodb1.example.net --port 27017',
        '#only: Error',
      );
      return shown.at(-1);
    });
    expect(errors).toEqual([
      { kind: 'out', text: 'MongoServerSelectionError: connect EHOSTUNREACH 10.0.0.11:27017' },
      { kind: 'out', text: 'MongoNetworkError: connect ECONNREFUSED 10.0.0.11:27017' },
    ]);
  });

  it('stops on a question, which would leave the block unfinished', () => {
    const line = [...docmap().get('selinux-prerequisites')!.exact!.matchAll(/.+/g)].join('\n');
    expect(() => playTerminal('install', `#title: x\n${line}`, docmap())).toThrow();
  });
});

describe('the lessons', () => {
  const all = modules().flatMap((m) => m.lessons.map((lesson) => ({ m, lesson })));
  const shown = all.flatMap(({ m, lesson }) =>
    lesson.sections.flatMap((s) =>
      s.exhibits.map((exhibit) => ({ where: `${m.id}/${lesson.id}: ${s.title}`, exhibit })),
    ),
  );

  it('go with every lab', () => {
    expect(modules().map((m) => m.lab.id)).toEqual(scenarios.map((s) => s.id));
  });

  it('use every entry of their own doc map file', () => {
    const used = new Set(all.flatMap(({ lesson }) => lesson.sources.map((e) => e.id)));
    const own = loadDocmap('9.0').filter((e) => e.file === 'lessons.yaml');
    expect(own.map((e) => e.id).filter((id) => !used.has(id))).toEqual([]);
  });

  it('can all be drawn', () => {
    for (const { where, exhibit } of shown) {
      const html = renderToStaticMarkup(createElement(ExhibitView, { exhibit, servers: 3 }));
      expect(html, where).toMatch(/^<(figure|table|div)/);
    }
  });

  // The text beside each block explains these lines. When one changes, read that text again.
  it('show this in their terminal blocks', async () => {
    const text = (t: Terminal) =>
      t.shown.map((l) =>
        l.kind === 'typed' ? l.prompt + l.text : l.kind === 'cut' ? '[...]' : l.text,
      );
    const blocks = shown
      .filter(
        (s): s is typeof s & { exhibit: Extract<Exhibit, { kind: 'terminal' }> } =>
          s.exhibit.kind === 'terminal',
      )
      .map(({ where, exhibit: { terminal } }) =>
        [`## ${where}: ${terminal.title}`, '', ...text(terminal), ''].join('\n'),
      );
    await expect(blocks.join('\n')).toMatchFileSnapshot('terminal-blocks.txt');
  });
});
