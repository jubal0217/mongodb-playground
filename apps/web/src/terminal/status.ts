import type { Playground } from '@playground/sim-core';
import { serverStatus } from '@playground/sim-core';
import type { Card } from './cards';

export const cardsOf = (pg: Playground): Card[] => pg.servers.map((_, k) => serverStatus(pg, k));

/**
 * The cards while a command that led from one playground to another still shows its output: as
 * they were, except where mongod stops or restarts. A replica set member takes 15 seconds to stop.
 * There is no "starting": systemctl start returns at once, and the recorded mongod listens within
 * half a second.
 */
export function busyCards(from: Playground, to: Playground): Card[] {
  const after = cardsOf(to);
  return cardsOf(from).map((card, k) => {
    const [was, is] = [from, to].map((pg) => pg.servers[k]!.mongod?.pid);
    if (was === undefined || was === is) return card;
    const again = after[k]!.mongod === 'running' || after[k]!.mongod === 'failed';
    return { ...card, mongod: again ? 'restarting' : 'stopping' };
  });
}
