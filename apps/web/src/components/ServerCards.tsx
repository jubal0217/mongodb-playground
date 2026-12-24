import type { MouseEvent } from 'react';
import type { Card } from '../terminal/cards';
import { mongodWords, portWords } from '../terminal/cards';

export interface ServerName {
  name: string;
  ip: string;
}

interface Props {
  servers: ServerName[];
  cards: readonly Card[];
  /** The server the terminal is on, or null for the laptop. */
  at: number | null;
  /** The terminal waits for an answer, so it can't go to another server. */
  waiting: boolean;
  ready: boolean;
  onOpen(server: number, e: MouseEvent): void;
}

const LIGHT: Record<Card['mongod'], 'on' | 'off' | 'busy' | 'failed'> = {
  'not-installed': 'off',
  stopped: 'off',
  failed: 'failed',
  running: 'on',
  stopping: 'busy',
  restarting: 'busy',
};

/** One card for each server: its state in words, and a click opens its terminal. */
export function ServerCards({ servers, cards, at, waiting, ready, onOpen }: Props) {
  const names = servers.map((s) => s.name);
  return (
    <div className="cards" role="group" aria-label="Servers">
      {servers.map((s, k) => {
        const card = cards[k]!;
        const here = at === k;
        const off = !ready || (waiting && !here);
        return (
          <button
            key={s.name}
            type="button"
            className="card"
            aria-pressed={here}
            aria-disabled={off || undefined}
            onClick={(e) => !off && onOpen(k, e)}
          >
            <span className="card-top">
              <b>{s.name}</b> <span className="card-ip muted">{s.ip}</span>{' '}
              {here && <span className="card-here">Your session</span>}{' '}
              {card.role && (
                <span className="chip role" data-role={card.role}>
                  {card.role}
                </span>
              )}
            </span>{' '}
            <span className="card-state">
              <span>
                <span className="led" data-light={LIGHT[card.mongod]} />
                {mongodWords(card)}
              </span>{' '}
              {card.port !== null && <span>{portWords(card, names)}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
