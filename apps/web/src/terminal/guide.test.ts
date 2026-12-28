import { describe, expect, it } from 'vitest';
import { install, replicaSet } from '@playground/scenarios';
import type { Scenario } from '@playground/scenarios';
import { ENTRIES, DOCMAP, lab, START } from './fakes';
import { Guide } from './guide';

/** The steps beside the terminal, followed through real labs. */

function start(sc: Scenario) {
  const pg = sc.start(DOCMAP, { start: START });
  const l = lab({ pg, atOnce: true, guide: new Guide(sc, ENTRIES, pg) });
  const guide = () => l.view().guide!;
  /** Types what the hint of the open card has, the command that comes first included. */
  const follow = () => {
    const { hint } = guide();
    if (hint!.first?.kind === 'question') return l.type(hint!.first.type!);
    if (hint!.first?.kind === 'server') return void l.session.switchTo(hint!.server);
    for (const row of [hint!.move, ...hint!.type]) if (row) l.type(row.text);
  };
  const until = (step: string) => {
    for (let n = 0; guide().next!.step !== step; n++) {
      if (n > 60) throw new Error(`never got to ${step}`);
      follow();
    }
  };
  return { ...l, guide, follow, until };
}
const REPO = DOCMAP.get('configure-repository')!.method!.command;

describe('the steps beside the terminal', () => {
  it('tick off what is done, and leave the open card where it is', () => {
    const l = start(install);
    expect(l.guide()).toMatchObject({
      done: {},
      next: { step: 'configure-repository', server: 0 },
      open: { step: 'configure-repository', server: 0 },
      hinted: false,
      built: null,
    });
    l.said.length = 0;
    l.type(`${REPO} > /dev/null`);
    expect(l.guide().done).toEqual({ 'configure-repository': [0] });
    expect(l.guide().progress).toEqual({ step: 2, count: 8, percent: 12 });
    expect(l.guide().next).toEqual({ step: 'install-mongodb', server: 0 });
    expect(l.guide().open.step).toBe('configure-repository');
    expect(l.said).toEqual(['Step done: Configure the repository.']);
    l.session.openStep(l.guide().next!);
    expect(l.guide().open.step).toBe('install-mongodb');
  });

  it('say how far the lab is, with the server when a step is for each of them', () => {
    const l = start(replicaSet);
    expect(l.guide().progress).toEqual({ step: 1, server: 'mongodb0', count: 11, percent: 0 });
    while (l.guide().next!.server === 0) l.follow();
    expect(l.guide().progress).toEqual({ step: 1, server: 'mongodb1', count: 11, percent: 24 });
    l.until('connect');
    expect(l.guide().progress).toEqual({ step: 8, count: 11, percent: 84 });
  });

  it('take a step back that came undone', () => {
    const l = start(install);
    l.until('connect');
    expect(l.guide().done['start-mongod']).toEqual([0]);
    l.type('sudo systemctl stop mongod');
    expect(l.guide().done['start-mongod']).toBeUndefined();
    expect(l.guide().next!.step).toBe('start-mongod');
  });

  it('show the hint in the card, until another step comes next', () => {
    const l = start(install);
    l.session.askHint();
    expect(l.guide().hinted).toBe(true);
    l.type('ls');
    expect(l.guide().hinted).toBe(true);
    l.follow();
    expect(l.guide().hinted).toBe(false);
    l.session.openStep(l.guide().next!);
    expect(l.guide().hinted).toBe(false);
  });

  it('put a question the terminal waits on before the step', () => {
    const l = start(install);
    l.follow();
    l.type('sudo yum install mongodb-org');
    expect(l.guide().hint).toMatchObject({
      step: 'install-mongodb',
      first: { kind: 'question', type: 'y' },
      move: null,
    });
  });

  it('follow the terminal to another server, and say which one a step is on', () => {
    const l = start(replicaSet);
    l.session.switchTo(2);
    expect(l.guide().open).toEqual({ step: 'set-hostname', server: 2 });
    expect(l.guide().hint!.first).toBeNull();
    l.until('name-resolution');
    l.session.openStep({ step: 'set-hostname', server: 1 });
    expect(l.guide().open.server).toBe(1);
    // A step for one server only stays on it.
    l.session.openStep({ step: 'initiate' });
    l.session.switchTo(1);
    expect(l.guide().open).toEqual({ step: 'initiate', server: 0 });
    l.type('exit');
    expect(l.view().at).toBeNull();
    // On the laptop the hint has the login to type, before the step's own command.
    expect(l.guide().hint).toMatchObject({
      first: { kind: 'server' },
      move: { text: 'ssh cloud-user@10.0.0.10' },
    });
    expect(l.session.askHint().split('\n')[1]).toBe('  ssh cloud-user@10.0.0.10');
  });

  it('have hints for the optional steps while one of them is open', () => {
    const l = start(install);
    l.follow();
    l.type('sudo yum install -y -q mongodb-org');
    expect(l.guide().hint!.step).toBe('verify-installation');
    l.session.openStep({ step: 'selinux-enforcement' });
    expect(l.guide().hint!.step).toBe('selinux-prerequisites');
    expect(l.guide().next!.step).toBe('verify-installation');
    // dnf asks before it installs, so this takes an answer.
    l.follow();
    l.follow();
    expect(l.guide().hint!.step).toBe('selinux-enforcement');
  });

  it('end with a summary, and stay done whatever comes after', () => {
    const l = start(install);
    for (let n = 0; !l.guide().built; n++) {
      if (n > 40) throw new Error('never finished');
      l.follow();
    }
    expect(l.guide()).toMatchObject({
      next: null,
      hint: null,
      summary: 'new',
      built: { proof: 'mongod 9.0.9, listening on 127.0.0.1:27017', commands: 7 },
      did: {
        'configure-repository@0': REPO,
        // The package turned this on.
        'enable-on-boot@0': 'sudo yum install -y mongodb-org',
      },
    });
    expect(l.said.at(-1)).toMatch(/Lab complete\. The summary is at the top of the Steps tab\.$/);
    l.type('exit', 'sudo systemctl stop mongod');
    expect(l.guide().next).toBeNull();
    expect(l.guide().done['start-mongod']).toEqual([0]);
    expect(l.guide().built!.commands).toBe(7);
    l.session.showSummary(false);
    expect(l.guide().summary).toBe('closed');
    // The optional steps are still there to do.
    l.session.openStep({ step: 'selinux-enforcement' });
    expect(l.guide().hint!.step).toBe('selinux-prerequisites');
  });

  it('count a command over several lines once, and keep all of it', () => {
    const l = start(replicaSet);
    l.until('initiate');
    l.type('exit', 'mongosh --quiet', 'rs.initiate({_id: "rs0", members: [');
    l.type(
      '{_id: 0, host: "mongodb0.example.net:27017"}, {_id: 1, host: "mongodb1.example.net:27017"},',
    );
    l.type('{_id: 2, host: "mongodb2.example.net:27017"}]})');
    expect(l.guide().did['initiate@0']!.split('\n')).toHaveLength(3);
  });

  it('keep the hint open when the terminal comes to the server it is for', () => {
    const l = start(replicaSet);
    l.session.openStep({ step: 'set-hostname', server: 1 });
    l.session.switchTo(1);
    l.session.askHint();
    l.session.switchTo(0);
    expect(l.guide()).toMatchObject({ hinted: false, open: { server: 0 } });
    while (l.guide().next!.server === 0) l.follow();
    l.session.openStep(l.guide().next!);
    l.session.askHint();
    expect(l.guide().hint!.first).toMatchObject({ kind: 'server' });
    l.session.switchTo(1);
    expect(l.guide().hinted).toBe(true);
  });

  it('notice a primary while nobody types, and name the command that asked', () => {
    const l = start(replicaSet);
    l.session.resume();
    l.until('initiate');
    l.follow();
    l.type('rs.conf()', 'rs.status()', 'show dbs');
    expect(l.guide().next!.step).toBe('ensure-primary');
    l.said.length = 0;
    l.pass(20_000);
    expect(l.guide().built!.proof).toMatch(/mongodb0 is PRIMARY/);
    expect(l.said.join(' ')).toContain('Step done: Find the primary. Lab complete.');
    expect(l.guide().did['ensure-primary@0']).toBe('rs.status()');
  });
});

describe('hint, typed in the terminal', () => {
  const shown = (l: ReturnType<typeof start>) => l.screen().slice(-4);

  it('prints the hint and marks it in the card, without the shell seeing it', () => {
    const l = start(install);
    l.session.openStep({ step: 'check-platform' });
    l.type('hint');
    expect(l.screen().join('')).toContain("Add MongoDB's repository.");
    expect(l.guide()).toMatchObject({ hinted: true, open: { step: 'configure-repository' } });
    // Prose wraps between words, not wherever the row ends.
    expect(l.screen().slice(1, 4).join(' ')).toContain('No editor works in the lab yet, so printf');
    expect(l.last()).toBe('[cloud-user@mongodb0 ~]$');
    expect(l.session.playground.servers[0]!.shell.history).toEqual([]);
    expect(l.said.at(-1)).toContain('sudo tee /etc/yum.repos.d/mongodb-org-9.0.repo');
    expect(l.session.transcript()).toContain('$ hint\nAdd MongoDB');
  });

  it('answers at a question, which then still waits', () => {
    const l = start(install);
    l.follow();
    l.type('sudo yum install mongodb-org', 'hint');
    expect(l.last()).toBe('Is this ok [y/N]:');
    expect(shown(l).join(' ')).toContain('Type y to go ahead.');
    expect(l.view().waiting).toBe(true);
    // The second question is about the signing key.
    l.type('y', 'y');
    expect(l.guide().done['install-mongodb']).toEqual([0]);
  });

  it('only says where to go when the step is on another server', () => {
    const l = start(replicaSet);
    l.until('connect');
    l.session.switchTo(1);
    l.type('hint');
    const text = l.screen().slice(-3).join(' ');
    expect(text).toContain('Go to mongodb0: click its card above the terminal.');
    expect(text).not.toContain('Start mongosh');
  });

  it('is an ordinary word in a password, in an unfinished command, and in a lab without steps', () => {
    const l = start(install);
    l.type('su -', 'hint');
    l.pass(1000);
    expect(l.screen().join(' ')).toContain('su: Authentication failure');
    l.type("echo 'a", 'hint', "b'");
    expect(l.screen().slice(-4, -1)).toEqual(['a', 'hint', 'b']);
    const bare = lab();
    bare.type('hint');
    expect(bare.screen()[1]).toBe('-bash: hint: command not found');
  });

  it('says that a finished lab is finished', () => {
    const l = start(install);
    for (let n = 0; !l.guide().built && n < 40; n++) l.follow();
    l.type('hint');
    expect(l.screen().join(' ')).toContain('Every step is done.');
  });
});

describe('notes', () => {
  it('are new until they have been in view, and fresh until the next command', () => {
    const l = start(install);
    l.type('echo x >> /etc/hosts');
    const [note] = l.view().notes;
    expect(note).toMatchObject({ kind: 'mistake', seen: false });
    expect(l.view().fresh).toBe(note!.id);
    l.session.sawNotes();
    expect(l.view().notes[0]!.seen).toBe(true);
    l.type('ls');
    expect(l.view().fresh).toBeNull();
  });
});
