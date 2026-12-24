'use client';

import '@xterm/xterm/css/xterm.css';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DocmapEntry } from '@playground/docmap/schema';
import type { Card } from '../terminal/cards';
import type { LabNote, LabView } from '../terminal/session';
import type { Lab as Running, LabPage } from '../terminal/start';
import { ResetLab } from './ResetLab';
import type { ServerName } from './ServerCards';
import { ServerCards } from './ServerCards';
import { Transcript } from './Transcript';

interface Props {
  scenario: string;
  title: string;
  servers: ServerName[];
  docmap: DocmapEntry[];
  /** The cards as the lab starts. */
  cards: Card[];
}

const BELL_MS = 150;
/** Messages kept in the page for screen readers. */
const KEPT = 20;

/** xterm.js and the simulator, once a page has loaded them. */
let loaded: typeof import('../terminal/start') | null = null;

export function Lab({ scenario, title, servers, docmap, cards }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const lab = useRef<Running>(null);
  const [view, setView] = useState<LabView>({ at: 0, waiting: false, notes: [], cards });
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  // One paragraph a message: a screen reader says each as it is added, two at once included.
  const [said, setSaid] = useState<{ n: number; text: string }[]>([]);
  const [ringing, setRinging] = useState(false);
  const [transcript, setTranscript] = useState<string | null>(null);
  /** Counts the times the lab was started again. */
  const [round, setRound] = useState(0);

  const count = useRef(0);
  const announce = (text: string) => {
    const n = ++count.current;
    setSaid((all) => [...all.slice(1 - KEPT), { n, text }]);
  };

  useLayoutEffect(() => {
    let gone = false;
    const page: LabPage = {
      box: box.current!,
      label: (at) => `Terminal on ${at === null ? 'your laptop' : servers[at]!.name}`,
      changed: setView,
      announce,
      bell: () => setRinging(true),
    };
    const open = ({ openLab }: NonNullable<typeof loaded>) => {
      lab.current = openLab(scenario, docmap, page);
      setState('ready');
      if (round) lab.current.focus();
    };
    const load = async () => {
      const start = await import('../terminal/start');
      await start.loadFont();
      loaded = start;
      if (!gone) open(start);
    };
    let frame = 0;
    if (loaded) open(loaded);
    else {
      // The page paints first. Then the terminal and the simulator load.
      frame = requestAnimationFrame(() => {
        load().catch((e: unknown) => {
          console.error(e);
          if (!gone) setState('failed');
        });
      });
    }
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      lab.current?.detach();
      lab.current = null;
    };
  }, [scenario, docmap, servers, round]);

  useEffect(() => {
    if (!ringing) return;
    const timer = setTimeout(() => setRinging(false), BELL_MS);
    return () => clearTimeout(timer);
  }, [ringing]);

  const here = view.at === null ? null : servers[view.at]!;
  return (
    <>
      <h1 className="sr-only">{title}</h1>
      <div className="lab-do">
        <ResetLab
          disabled={state !== 'ready'}
          onReset={() => {
            lab.current = null;
            loaded?.endLab(scenario);
            setSaid([]);
            announce('The lab started again.');
            setRound(round + 1);
          }}
        />
        <button
          type="button"
          className="btn secondary small-btn"
          disabled={state !== 'ready'}
          onClick={() => setTranscript(lab.current?.transcript() ?? '')}
        >
          Transcript
        </button>
      </div>

      <ServerCards
        servers={servers}
        cards={view.cards}
        at={view.at}
        waiting={view.waiting}
        ready={state === 'ready'}
        onOpen={(server, e) => {
          lab.current?.switchTo(server);
          // After a click the next thing is to type. With the keyboard, Tab leads to the terminal.
          if (e.detail > 0) lab.current?.focus();
        }}
      />

      <section
        className="term"
        id="terminal"
        aria-label="Terminal"
        data-bell={ringing || undefined}
        // The skip link and a click on the title land here.
        tabIndex={-1}
        onFocus={(e) => e.target === e.currentTarget && lab.current?.focus()}
      >
        <p className="term-title">
          <b>{here ? here.name : 'Your laptop'}</b>
          {here && <span>{here.ip}</span>}
          {servers.length > 1 && view.waiting && (
            <span className="term-aside">Finish this command to change servers</span>
          )}
        </p>
        <div className="term-box" ref={box}>
          {state === 'loading' && <p className="term-wait">Starting the servers…</p>}
          {state === 'failed' && (
            <p className="term-wait">
              The terminal didn&apos;t load. Reload the page to try again.
            </p>
          )}
        </div>
      </section>
      <p className="muted small term-help">
        Click the terminal and type. Tab completes commands and paths in it. To leave it with the
        keyboard, press <kbd>Esc</kbd>, then <kbd>Tab</kbd>.
      </p>
      <div className="sr-only" role="log" aria-live="polite">
        {said.map(({ n, text }) => (
          <p key={n}>{text}</p>
        ))}
      </div>

      <LabNotes notes={view.notes} servers={servers} />
      <Transcript text={transcript} onClose={() => setTranscript(null)} />
    </>
  );
}

function LabNotes({ notes, servers }: { notes: readonly LabNote[]; servers: Props['servers'] }) {
  return (
    <section className="lab-notes" aria-labelledby="h-notes">
      <h2 id="h-notes">Lab notes</h2>
      {notes.length === 0 ? (
        <p className="muted">When a command needs explaining, a note shows up here.</p>
      ) : (
        <ul role="list">
          {notes.map((n) => (
            <li key={n.id}>
              <p className="note-head">
                <span className="chip">{n.kind === 'mistake' ? 'Mistake' : 'Tip'}</span>
                {servers.length > 1 && (
                  <span className="muted small">
                    {n.server === null ? 'Your laptop' : servers[n.server]!.name}
                  </span>
                )}
              </p>
              <p>{n.text}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
