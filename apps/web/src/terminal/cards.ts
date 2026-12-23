import type { PortStatus, ServerStatus } from '@playground/sim-core';

/**
 * The words on the server cards. The page loads these before the simulator, so nothing here may
 * import it, except for types.
 */

/** A server's card: its status, or what mongod is busy with while a command's output shows. */
export interface Card extends Omit<ServerStatus, 'mongod'> {
  mongod: ServerStatus['mongod'] | 'stopping' | 'restarting';
}

const MONGOD: Record<Card['mongod'], string> = {
  'not-installed': 'mongod not installed',
  stopped: 'mongod stopped',
  failed: 'mongod failed',
  running: 'mongod running',
  stopping: 'mongod stopping',
  restarting: 'mongod restarting',
};
const PORT: Record<Extract<PortStatus, string>, string> = {
  blocked: '27017 blocked by the firewall',
  closed: '27017 closed',
  localhost: '27017 on localhost only',
  members: '27017 open to members',
  everyone: '27017 open to all hosts',
};

export const mongodWords = (card: Card): string => MONGOD[card.mongod];

export function portWords({ port }: Card, names: readonly string[]): string | null {
  if (port === null) return null;
  if (typeof port === 'string') return PORT[port];
  return `27017 open to ${port.only.map((k) => names[k]).join(' and ')} only`;
}

/** What changed on the cards, for a screen reader: one sentence a server. */
export function changes(
  before: readonly Card[],
  after: readonly Card[],
  names: readonly string[],
): string[] {
  return after.flatMap((card, k) => {
    const words = (c: Card) => [c.role, mongodWords(c), portWords(c, names)];
    const old = words(before[k]!);
    const news = words(card).filter((w, i) => w && w !== old[i]);
    return news.length ? [`${names[k]}: ${news.join(', ')}.`] : [];
  });
}
