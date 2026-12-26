import type { Scenario } from './define';
import { install } from './install';
import { replicaSet } from './replica-set';

export * from './checks';
export { commandsOf, defineScenario, no, ok, serversOf, stepCommands } from './define';
export type { Command, Docmap, Hint, HintContext, Scenario, Step, Verdict, Where } from './define';
export { finished, goals, inOrder, nextGoal, nextHint, question } from './progress';
export type { First, Goal, NextHint } from './progress';
export { install, replicaSet };

export const scenarios: Scenario[] = [install, replicaSet];
