/* eslint-disable no-control-regex -- the saved lines have colour codes. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Scenario } from '@playground/scenarios';
import { install, replicaSet, scenarios } from '@playground/scenarios';
import { DOCMAP, ENTRIES, lab, START } from './fakes';
import { Guide } from './guide';
import type { SavedLab } from './saved';
import { readable } from './saved';
import { SCROLLBACK } from './session';

type Lab = ReturnType<typeof lab>;

const WEEK = 7 * 86400;
/** As the browser keeps it, or a file. */
const copy = (saved: SavedLab) => JSON.parse(JSON.stringify(saved)) as SavedLab;

const begin = (sc: Scenario): Lab => {
  const pg = sc.start(DOCMAP, { start: START });
  return lab({ pg, atOnce: true, guide: new Guide(sc, ENTRIES, pg) });
};
const restore = (sc: Scenario, saved: SavedLab, now: number): Lab =>
  lab({ saved, now, atOnce: true, guide: new Guide(sc, ENTRIES, saved.pg, saved.guide) });
const again = (sc: Scenario, l: Lab): Lab => restore(sc, copy(l.session.save()!), l.now());

/** Types what the hint has, on the server it is for. False once every step is done. */
function follow(l: Lab): boolean {
  // Long enough for an election.
  l.pass(20_000);
  const { hint, open } = l.view().guide!;
  if (!hint) return false;
  if (hint.step !== open.step) l.session.openStep(hint);
  if (hint.first?.kind === 'server') return l.session.switchTo(hint.server);
  if (hint.first?.kind === 'question') l.type(hint.first.type!);
  else for (const row of [hint.move, ...hint.type]) if (row) l.type(row.text);
  return true;
}

describe('a saved lab', () => {
  it.each(scenarios.map((sc) => [sc.id, sc] as const))(
    'goes on as if it had never been away: %s',
    (_, sc) => {
      const stayed = begin(sc);
      let left = begin(sc);
      for (const l of [stayed, left]) l.type('cat /etc/shadow', 'hint');
      for (let n = 0; follow(stayed); n++) {
        expect(n).toBeLessThan(80);
        left = again(sc, left);
        follow(left);
        expect(left.view()).toEqual(stayed.view());
        expect(left.session.transcript()).toBe(stayed.session.transcript());
      }
      expect(left.view().guide!.summary).toBe('new');
      expect(left.session.save()).toEqual(copy(stayed.session.save()!));
    },
  );

  it('is there once something was run, and never with half a command’s output', () => {
    const l = lab();
    l.keys('ls');
    expect(l.session.save()).toBeNull();
    l.type('');
    expect(l.session.save()!.panes[0]!.lines).toHaveLength(1);
    l.type('sleep 2; echo slept');
    expect(l.session.save()).toBeNull();
    expect(l.session.save(true)!.panes[0]!.lines.at(-1)).toBe('slept');
  });

  it('looks as it did, colours included', () => {
    const l = begin(install);
    l.type('echo one', 'cat <<X', 'two', 'X', 'hint');
    l.keys('sleep\x03');
    const { panes } = l.session.save()!;
    const typed = (text: string) => `\x1b[97m${text}\x1b[0m`;
    expect(panes[0]!.lines).toEqual(
      expect.arrayContaining([
        expect.stringContaining(`$ ${typed('echo one')}`),
        `> ${typed('two')}`,
        expect.stringMatching(/^\x1b\[90m.*\x1b\[0m$/),
        expect.stringContaining(`$ ${typed('sleep')}^C`),
      ]),
    );
    const back = again(install, l);
    expect(back.screen()).toEqual(l.screen());
    expect(back.session.transcript()).not.toContain('\x1b');
  });

  it('waits for the answer it waited for, and has no password in it', () => {
    const l = lab({ atOnce: true });
    l.type('su -');
    const asked = lab({ saved: copy(l.session.save()!), atOnce: true });
    expect(asked.last()).toBe('Password:');
    expect(asked.view().waiting).toBe(true);
    asked.type('hunter2');
    expect(asked.screen().join('\n')).toContain('su: Authentication failure');
    expect(JSON.stringify(asked.session.save())).not.toContain('hunter2');
  });

  it('has the terminals the learner hasn’t come back to', () => {
    const l = lab({ servers: 3, atOnce: true });
    l.type('echo zero');
    l.session.switchTo(1);
    l.type('echo one');
    l.session.switchTo(2);
    l.type('exit');
    // Twice, as the first copy's terminals were never opened.
    const once = lab({ saved: copy(l.session.save()!), atOnce: true });
    const twice = lab({ saved: copy(once.session.save()!), atOnce: true });
    expect(twice.view().at).toBeNull();
    expect(twice.last()).toMatch(/^you@laptop/);
    twice.session.switchTo(0);
    expect(twice.screen()).toContain('zero');
    twice.session.switchTo(1);
    expect(twice.screen()).toContain('one');
    expect(
      twice.session
        .save()!
        .panes.map((p) => p.server)
        .sort(),
    ).toEqual([0, 1]);
  });

  it('has as many lines of a terminal as the terminal itself keeps', () => {
    let l = lab({ atOnce: true });
    for (let n = 0; n < 2; n++) {
      for (let k = 0; k <= SCROLLBACK; k++) l.type('');
      const { lines } = l.session.save()!.panes[0]!;
      expect(lines).toHaveLength(SCROLLBACK);
      expect(lines.filter((line) => line.includes('Earlier lines were not saved'))).toHaveLength(1);
      l = lab({ saved: copy(l.session.save()!), atOnce: true });
    }
  });

  it('has servers that kept running', () => {
    const l = lab({ atOnce: true });
    l.type('sleep 600');
    const back = lab({ saved: copy(l.session.save()!), now: WEEK, atOnce: true });
    back.session.resume();
    back.type('date');
    // The lab's clock keeps the ten minutes it was ahead.
    expect(back.screen()).toContain('Tue Dec 15 09:10:00 AM UTC 2026');
  });

  it('opens the next step when the one that was open is no longer there', () => {
    const l = begin(install);
    follow(l);
    const saved = copy(l.session.save()!);
    saved.guide!.open = { step: 'gone', server: 0 };
    expect(restore(install, saved, 0).view().guide!.open.step).toBe('install-mongodb');
  });
});

/**
 * Labs saved by the first version of the site that did. Learners' browsers have such labs, so these
 * files stay as they are, and every version has to go on with them or say that it can't.
 */
describe('a lab saved by an older version', () => {
  const file = (name: string) =>
    JSON.parse(
      gunzipSync(readFileSync(join(import.meta.dirname, 'fixtures', name))).toString(),
    ) as SavedLab;

  it.each([
    ['install-1.json.gz', install],
    ['replica-set-1.json.gz', replicaSet],
  ])('can still be finished: %s', (name, sc) => {
    const saved = file(name);
    expect(readable(saved, sc)).toBe(true);
    expect(saved.guide!.built).toBeNull();
    const l = restore(sc, saved, WEEK);
    l.session.resume();
    for (let n = 0; follow(l); n++) expect(n).toBeLessThan(80);
    expect(l.view().guide!.built).toBeTruthy();
    expect(l.view().guide!.did).toMatchObject(saved.guide!.did);
  });
});
