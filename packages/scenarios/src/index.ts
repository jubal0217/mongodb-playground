import { createUser } from './create-user';
import type { Scenario } from './define';
import { install } from './install';
import { mongodConf } from './mongod-conf';
import { osConfig } from './os-config';
import { replicaSet } from './replica-set';

export * from './checks';
export {
  commandsOf,
  defineScenario,
  forMongosh,
  no,
  ok,
  serversOf,
  stepCommands,
  triesConnection,
} from './define';
export type { Command, Docmap, Hint, HintContext, Scenario, Step, Verdict, Where } from './define';
export { finished, goals, inOrder, nextGoal, nextHint, question } from './progress';
export type { First, Goal, NextHint } from './progress';
export { createUser, install, mongodConf, osConfig, replicaSet };

/** In the order the site lists them. */
export const scenarios: Scenario[] = [install, mongodConf, createUser, osConfig, replicaSet];
