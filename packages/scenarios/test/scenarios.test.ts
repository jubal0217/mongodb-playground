import { loadDocmap } from '@playground/docmap';
import { describe, expect, it } from 'vitest';
import { commandsOf, defineScenario, goals, install, replicaSet, scenarios } from '../src';
import type { Scenario, Step } from '../src';
import { begin, DOCMAP, finished, walk } from './helpers';

describe('scenarios: hint walks', () => {
  for (const sc of scenarios) {
    it(`${sc.id}: the hints alone finish it`, () => {
      const { pg, hints } = walk(sc);
      expect(finished(sc, pg)).toBe(true);
      // Each hint moves things on: none comes back more than a few times.
      const counts = new Map<string, number>();
      for (const h of hints)
        counts.set(`${h.step}@${h.server}`, (counts.get(`${h.step}@${h.server}`) ?? 0) + 1);
      expect(Math.max(...counts.values())).toBeLessThanOrEqual(3);
    });
  }

  it('install: with the optional steps, the hints build and apply the SELinux policy too', () => {
    const { pg, hints } = walk(install, { optional: true });
    expect(goals(install, pg).every((g) => g.status !== 'todo')).toBe(true);
    expect(hints.map((h) => h.step)).toEqual(
      expect.arrayContaining([
        'selinux-prerequisites',
        'selinux-download',
        'selinux-build',
        'selinux-apply',
      ]),
    );
    expect(hints.some((h) => h.first?.type === 'y')).toBe(true);
  });
});

describe('scenarios: the doc map', () => {
  const files = new Map(loadDocmap('9.0').map((e) => [e.id, e.file]));

  for (const sc of scenarios) {
    it(`${sc.id}: every step links to entries in ${sc.docmap}`, () => {
      for (const st of sc.steps) {
        for (const id of st.docs) expect(files.get(id), `${st.id} → ${id}`).toBe(sc.docmap);
      }
    });

    it(`${sc.id}: every line a hint types is a doc map command, or the lab's own plumbing`, () => {
      const shown = new Set(
        [...DOCMAP.keys()].flatMap((id) => {
          try {
            return commandsOf(DOCMAP, id);
          } catch {
            return [];
          }
        }),
      );
      // Lines the lab adds around the doc map's commands: moving about, leaving mongosh, answering
      // questions, looking at mongod's status and config, and the per-member forms of the commands.
      const plumbing =
        /^(cd( .*)?|exit|y|n|yes|use \w+|systemctl status mongod|cat \/etc\/mongod\.conf)$/;
      const member = (l: string) =>
        l.replace(/mongodb[012]\.example\.net/g, 'mongodb0.example.net');
      for (const opts of [{}, { optional: true }]) {
        const { hints } = walk(sc, opts);
        for (const h of hints) {
          for (const line of [h.first?.type ?? '', ...h.type].filter(Boolean)) {
            const known =
              shown.has(line) ||
              shown.has(member(line)) ||
              shown.has(line.replace(/mongodb[02]\.example\.net/, 'mongodb1.example.net')) ||
              plumbing.test(line);
            expect(known, `${h.step}: ${line}`).toBe(true);
          }
        }
      }
    });
  }

  it('every entry a step names exists, and the others are for hints or for docs-check alone', () => {
    const named = new Set(scenarios.flatMap((sc) => sc.steps.flatMap((st) => st.docs)));
    for (const id of named) expect(DOCMAP.has(id), id).toBe(true);
    // lessons.yaml is for the lessons, whose own test looks for entries nothing uses.
    const unused = loadDocmap('9.0')
      .filter((e) => e.file !== 'lessons.yaml' && !named.has(e.id))
      .map((e) => e.id);
    const hints = [
      'conf-reset-port',
      'restore-mongod-conf',
      'mongosh-disconnect',
      'rs-add-member',
      'rs-firewall-move',
      'rs-fix-hosts-line',
      'rs-reset-bindip',
      'rs-reset-replsetname',
    ];
    const checked = ['init-system', 'mongosh-verify-connection', 'restart-mongod', 'stop-mongod'];
    expect(unused.sort()).toEqual([...hints, ...checked].sort());
  });
});

describe('scenarios: goals', () => {
  it('install starts with the reading steps open and nothing done', () => {
    const g = goals(install, begin(install));
    expect(g.filter((x) => x.status === 'read').map((x) => x.step)).toEqual([
      'about-this-task',
      'check-platform',
      'default-directories',
    ]);
    // The package enables mongod, so that step is done as soon as it's installed, not before.
    expect(g.find((x) => x.step === 'enable-on-boot')?.status).toBe('todo');
    expect(g.find((x) => x.step === 'configure-repository')).toMatchObject({
      status: 'todo',
      why: 'missing',
    });
  });

  it('replica-set has each per-member step once for each server', () => {
    const g = goals(replicaSet, begin(replicaSet));
    expect(g.filter((x) => x.step === 'firewall').map((x) => x.server)).toEqual([0, 1, 2]);
    expect(g.filter((x) => x.step === 'initiate').map((x) => x.server)).toEqual([0]);
    expect(g.find((x) => x.step === 'set-hostname')?.why).toBe('unset');
  });

  it('replica-set starts with MongoDB installed and mongod running on each server, at the time asked', () => {
    const pg = begin(replicaSet);
    expect(pg.start + pg.clock).toBe(1796720400);
    for (const sv of pg.servers) {
      expect(sv.mongod).not.toBeNull();
      expect(sv.shell.history).toEqual([]);
    }
  });
});

describe('defineScenario', () => {
  const base = (steps: Step[]): Scenario => ({
    id: 'x',
    title: 'X',
    version: '9.0',
    docmap: 'install.yaml',
    nodes: [{ name: 'mongodb0', ip: '10.0.0.10' }],
    start: () => begin(install),
    proof: () => '',
    steps,
  });
  const step: Step = { id: 'a', title: 'A', docs: ['platform-support'], read: true };

  it('turns down what a scenario must not have', () => {
    expect(() => defineScenario({ ...base([step]), id: 'Bad Id' })).toThrow(/kebab-case/);
    expect(() => defineScenario(base([step, step]))).toThrow(/used twice/);
    expect(() => defineScenario(base([{ ...step, docs: [] }]))).toThrow(/no doc map entry/);
    expect(() => defineScenario(base([{ ...step, read: false }]))).toThrow(/needs a check/);
    expect(() => defineScenario(base([{ ...step, check: () => ({ ok: true }) }]))).toThrow(
      /to read/,
    );
    expect(() => defineScenario(base([{ ...step, servers: [3] }]))).toThrow(/server 3/);
    expect(() => defineScenario(base([{ ...step, group: 'G' }]))).toThrow(/have a group/);
  });

  it('accepts a good one', () => {
    expect(defineScenario(base([step])).id).toBe('x');
  });
});
