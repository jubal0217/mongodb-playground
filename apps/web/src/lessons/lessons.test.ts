import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { loadDocmap } from '@playground/docmap';
import { scenarios } from '@playground/scenarios';
import { ExhibitView } from '../components/Exhibits';
import { Words } from '../components/Words';
import { docmap } from '../content/docmap';
import type { Exhibit } from './lessons';
import { lessonsFor, modules, parseLesson, parseModule } from './lessons';
import type { Terminal } from './play';
import { playTerminal } from './play';

const FILE = `---
summary: One \`line\`.
lab: install
follows: [rs-hostnames]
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

  it('takes a minute for each 200 words it has begun', () => {
    expect(read(FILE).minutes).toBe(1);
    expect(read(FILE.replace('Before', 'word '.repeat(400) + 'Before')).minutes).toBe(3);
  });

  const terminal = (...lines: string[]) =>
    FILE.replace('| Name |', ['```terminal install', ...lines, '```', '', '| Name |'].join('\n'));
  it.each([
    ['no settings', FILE.replace(/^---[\s\S]*?---\n/, ''), /starts with a block of settings/],
    ['a setting too few', FILE.replace(/summary.*\n/, ''), /summary needs a text/],
    ['an empty setting', FILE.replace(/summary.*\n/, 'summary:\n'), /summary needs a text/],
    ['a setting of another kind', FILE.replace('[rs-hostnames]', 'x'), /follows needs a list/],
    ['a setting too many', FILE.replace('follows', 'order: 1\nfollows'), /nothing reads order/],
    ['pages that are not the docs', FILE.replace('rs-hostnames', 'show-hosts'), /isn't one/],
    ['a summary with a list', FILE.replace(/summary.*\n/, 'summary: "- a"\n'), /one paragraph/],
    ['a second title', FILE + '\n# Another\n\nText\n', /has one title/],
    [
      'half a table before the sections',
      FILE.replace('Before', '| Before'),
      /starts and ends with/,
    ],
    ['a lab that is not there', FILE.replace('lab: install', 'lab: x'), /No lab "x"/],
    ['no sections', FILE.replace(/## What[\s\S]*/, ''), /needs sections/],
    ['a heading twice', FILE + FILE.slice(FILE.indexOf('## ')), /a heading of its own/],
    ['markup in a heading', FILE.replace('What it is', 'What `it` is'), /has words only/],
    ['an unknown source', FILE.replace('docs:rs-conn', 'docs:conn'), /No doc map entry "conn/],
    [
      'a source without a page',
      FILE.replace('docs:rs-conn', 'docs:rs-no-access-control) [x](docs:rs-conn'),
      /has no page to link to/,
    ],
    ['a web address', FILE.replace('lab:install', 'https://example.com'), /Nothing to link to/],
    ['a lesson that is not there', FILE.replace('lesson:a/b', 'lesson:a/c'), /Nothing to link to/],
    ['bold text', FILE.replace('Before', '**Before**'), /Markdown that isn't read here/],
    ['struck text', FILE.replace('Before', '~~Before~~'), /Markdown that isn't read here/],
    ['a picture', FILE.replace('Before', '![x](docs:rs-hostnames)'), /Markdown that isn't/],
    ['a character by its name', FILE.replace('Before', '&amp;'), /Markdown that isn't read here/],
    ['a list in a list', FILE.replace('- two', '  - two'), /where only words are read/],
    ['a numbered list', FILE.replace('- one\n- two', '1. one\n2. two'), /where only words/],
    ['a list right after a line', FILE.replace('- one', 'These:\n- one'), /where only words/],
    ['a line across the page', FILE.replace('- one\n- two', '---'), /where only words are read/],
    ['uneven rows', FILE.replace('| first |', '| first | x |'), /uneven rows/],
    ['rows without their ends', FILE.replace('| `a` | first |', '| `a` | first'), /ends with \|/],
    ['another kind of note', FILE.replace('Docs note:', 'Note:'), /starts with Docs note or/],
    ['a note with two paragraphs', FILE + '>\n> More.\n', /where only words are read/],
    ['two notes in one', FILE + '> Lab only: More.\n', /an empty line between them/],
    ['a section with nothing beside it', FILE.replace(/\| Name[\s\S]*/, ''), /something to show/],
    ['a block without an end', FILE + '\n```docs rs-initiate\nx\n', /never ends/],
    ['an unknown block', FILE + '\n```quiz x\ny\n```\n', /Nothing shows a block named "quiz"/],
    ['an unknown drawing', FILE + '\n```figure x\ny\n```\n', /No drawing "x"/],
    ['text the docs do not have', FILE + '\n```docs rs-connectivity\nx\n```\n', /has no text/],
    ['a terminal without a title', terminal('getenforce'), /starts with a #title/],
    ['a title without words', terminal('#title:', 'getenforce'), /isn't "#name: value"/],
    ['a terminal without a command', terminal('#title: x'), /needs a command/],
    ['an unknown command', terminal('#title: x', 'uname -r'), /"uname -r" isn't in the doc map/],
    ['an unknown directive', terminal('#title: x', '#and: y'), /isn't a directive/],
    ['a directive too late', terminal('#title: x', 'getenforce', '#after: connect'), /this place/],
    ['a wait that is no number', terminal('#title: x', '#wait: 5s', 'getenforce'), /isn't a dir/],
    ['an unknown step', terminal('#title: x', '#after: y', 'getenforce'), /has no step "y"/],
    ['a line that is not there', terminal('#title: x', 'getenforce', '#only: y'), /has no "y"/],
    [
      'a step to leave out that comes later',
      terminal('#title: x', '#after: install-mongodb', '#without: connect on mongodb0'),
      /Nothing to leave out/,
    ],
  ])('stops the build on %s', (_, file, message) => {
    expect(() => read(file)).toThrow(message);
  });

  it('can have a line in a block that looks like a heading', () => {
    const file = FILE + '\n```docs configure-repository\n# a.repo\n```\n';
    expect(read(file).sections[0]!.exhibits.at(-1)).toMatchObject({ of: '# a.repo' });
  });
});

describe('a module', () => {
  const MODULE = `---
order: 1
labs: [install]
lessons: [one]
---

# Title

About it.
`;

  it('has its labs, its lessons and what it is about', () => {
    expect(parseModule(MODULE, ['module.md', 'one.md', '.DS_Store'])).toMatchObject({
      order: 1,
      title: 'Title',
      labs: [{ id: 'install' }],
      lessons: ['one'],
      about: [{ kind: 'p', text: ['About it.'] }],
    });
  });

  it.each([
    ['an order that is no number', MODULE.replace('1', 'first'), /order needs a number/],
    ['one lesson that is no list', MODULE.replace('[one]', 'one'), /lessons needs a list/],
    ['an unknown lab', MODULE.replace('install', 'x'), /No lab "x"/],
    ['a second title', MODULE + '\n# Another\n\nText\n', /has one title/],
    ['a lesson it does not list', MODULE.replace('[one]', '[two]'), /doesn't list one.md/],
  ])('stops the build on %s', (_, file, message) => {
    expect(() => parseModule(file, ['module.md', 'one.md'])).toThrow(message);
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

  it('keeps the prompt that a command left, until the next one or Enter', () => {
    const { shown } = play(
      'replica-set',
      '#title: x',
      '#after: initiate',
      '#wait: 12',
      'db.hello().primary',
      '#enter',
      'db.hello().primary',
    );
    const prompts = shown.flatMap((l) => (l.kind === 'typed' ? l.prompt : []));
    expect(prompts).toEqual([
      'rs0 [direct: secondary] test> ',
      'rs0 [direct: primary] test> ',
      'rs0 [direct: primary] test> ',
    ]);
  });

  it('says where each command ran when it goes from one server to another', () => {
    const { server, shown } = play(
      'replica-set',
      '#title: x',
      '#after: restart',
      'getenforce',
      '#server: mongodb2',
      'getenforce',
    );
    expect(server).toBeNull();
    expect(shown.map((l) => (l.kind === 'server' ? l.name : l.kind))).toEqual([
      'mongodb0',
      'typed',
      'out',
      'mongodb2',
      'typed',
      'out',
    ]);
    expect(play('replica-set', '#title: x', 'getenforce').server).toBe('mongodb0');
  });

  it('stays in the shell when a connection test before it failed', () => {
    const { shown } = play(
      'replica-set',
      '#title: x',
      '#after: test-connections',
      '#without: firewall on mongodb1',
      'cat /etc/hosts',
    );
    expect(shown[0]).toMatchObject({ prompt: '[cloud-user@mongodb0 ~]$ ' });
  });

  it('types passwords at the question, with stars, and never shows them', () => {
    const login = 'mongosh --port 27017 --authenticationDatabase "admin" -u "myUserAdmin" -p';
    const { shown } = play(
      'create-user',
      '#title: x',
      '#after: start-again',
      login,
      '#password: wrong one',
      login,
      '#password: a password',
      '#only: Connecting to',
    );
    const text = shown.map((l) => ('text' in l ? l.text : ''));
    expect(text).toContain('Enter password: *********');
    expect(text).toContain('MongoServerError: Authentication failed.');
    expect(text.join()).not.toContain('wrong one');
    expect(() => play('create-user', '#title: x', '#after: start-again', login)).toThrow(
      /needs a #password/,
    );
    expect(() => play('create-user', '#title: x', 'show dbs', '#password: x')).toThrow(
      /Nothing asks/,
    );
  });

  it('goes through a restart of the server to a new login', () => {
    const { server, shown } = play(
      'os-config',
      '#title: x',
      '#after: restart-server',
      'sudo reboot',
      'ssh cloud-user@10.0.0.10',
      'ulimit -n',
    );
    expect(server).toBe('mongodb0');
    expect(shown.flatMap((l) => (l.kind === 'typed' ? [l.prompt] : []))).toEqual([
      '[cloud-user@mongodb0 ~]$ ',
      'you@laptop:~$ ',
      '[cloud-user@mongodb0 ~]$ ',
    ]);
  });

  it('stops when the lab has something to say about a command', () => {
    const docs = new Map(docmap());
    docs.set('list-directories', {
      ...docs.get('list-directories')!,
      method: { command: "rpm -qa 'mongodb*'", kind: 'extra', source: 'rpm(8)' },
    });
    expect(() => playTerminal('install', "#title: x\nrpm -qa 'mongodb*'", docs)).toThrow(
      /The lab says/,
    );
  });

  it('stops on a question, which would leave the block unfinished', () => {
    const docs = new Map(docmap());
    docs.set('install-mongodb-org', {
      ...docs.get('install-mongodb-org')!,
      exact: 'sudo yum install mongodb-org',
    });
    const body = '#title: x\n#after: configure-repository\nsudo yum install mongodb-org';
    expect(() => playTerminal('install', body, docs)).toThrow(/asks a question/);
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
    const labs = modules().flatMap((m) => m.labs.map((l) => l.id));
    expect(labs).toEqual(scenarios.map((s) => s.id));
    for (const id of labs) expect(lessonsFor(id), id).not.toEqual([]);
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

  it('name the source of every command, quote and link', () => {
    const labels = { official: 'MongoDB docs', extra: 'Not in docs', lab: 'Lab only' };
    const html = (x: Exhibit) =>
      renderToStaticMarkup(createElement(ExhibitView, { exhibit: x, servers: 3 }));
    for (const { where, exhibit: x } of shown) {
      if (x.kind === 'docs') expect(html(x), where).toContain(`aria-label="${labels.official}: `);
      if (x.kind === 'note') {
        expect(html(x), where).toContain(`${x.label}</p>`);
        expect(html(x).includes('aria-label="Lab only"'), where).toBe(x.label === 'Lab only');
      }
      if (x.kind !== 'terminal') continue;
      const { rows, server } = x.terminal;
      expect(rows.length, where).toBeGreaterThan(0);
      for (const r of rows) expect(html(x), where).toContain(`aria-label="${labels[r.kind]}: `);
      expect(html(x).includes('typed on'), where).toBe(server !== null);
      const cut = x.terminal.shown.some((l) => l.kind === 'cut');
      expect(html(x).includes('(some lines left out)'), where).toBe(cut);
    }
    const link = (from: 'official' | 'extra') =>
      renderToStaticMarkup(
        createElement(Words, { text: [{ to: 'https://x', from, text: ['y'] }] }),
      );
    expect(link('official')).toContain(`aria-label="${labels.official}"`);
    expect(link('extra')).toContain(`aria-label="${labels.extra}"`);
    const { text } = read(FILE.replace('docs:replica-set-oplog', 'docs:firewalld-zones'))
      .sections[0]!;
    expect(JSON.stringify(text)).toContain('"from":"extra"');
  });

  // The text beside each block explains these lines. When one changes, read that text again.
  it('show this in their terminal blocks', async () => {
    const text = (t: Terminal) =>
      t.shown.map((l) =>
        l.kind === 'typed'
          ? l.prompt + l.text
          : l.kind === 'cut'
            ? '[...]'
            : l.kind === 'server'
              ? `(on ${l.name})`
              : l.text,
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
