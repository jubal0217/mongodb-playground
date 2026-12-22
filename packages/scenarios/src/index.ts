import type { Scenario } from './define';
import { install } from './install';
import { replicaSet } from './replica-set';

export * from './checks';
export { commandsOf, defineScenario, no, ok, serversOf } from './define';
export type { Docmap, Hint, HintContext, Scenario, Step, Verdict, Where } from './define';
export { finished, goals, nextHint } from './progress';
export type { Goal, NextHint } from './progress';
export { install, replicaSet };

export const scenarios: Scenario[] = [install, replicaSet];
