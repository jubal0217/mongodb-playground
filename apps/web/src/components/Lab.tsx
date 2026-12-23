'use client';

import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import type { DocmapEntry } from '@playground/docmap/schema';
import type { LabNote, LabView } from '../terminal/session';
import type { Lab as Started } from '../terminal/start';
import { Transcript } from './Transcript';

interface Props {
  scenario: string;
  title: string;
  servers: { name: string; ip: string }[];
  docmap: DocmapEntry[];
}

const BELL_MS = 150;
/** Messages kept in the page for screen readers. */
const KEPT = 20;

export function Lab({ scenario, title, servers, docmap }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const lab = useRef<Started>(null);
  const [view, setView] = useState<LabView>({ at: 0, waiting: false, notes: [] });
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  // One paragraph a message: a screen reader says each as it is added, two at once included.
  const [said, setSaid] = useState<{ n: number; text: string }[]>([]);
  const [ringing, setRinging] = useState(false);
  const [transcript, setTranscript] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    const load = async () => {
      const { startLab } = await import('../terminal/start');
      if (gone || !box.current) return;
      const started = await startLab({
        scenario,
        docmap,
        box: box.current,
        label: (at) => `Terminal on ${at === null ? 'your laptop' : servers[at]!.name}`,
        changed: setView,
        announce: (text) =>
          setSaid((all) => [...all.slice(1 - KEPT), { n: (all.at(-1)?.n ?? 0) + 1, text }]),
        bell: () => setRinging(true),
      });
      if (gone) return started.dispose();
      lab.current = started;
      setState('ready');
    };
    // The page paints first. Then the terminal and the simulator load.
    const frame = requestAnimationFrame(() => {
      load().catch((e: unknown) => {
        console.error(e);
        if (!gone) setState('failed');
      });
    });
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      lab.current?.dispose();
      lab.current = null;
    };
  }, [scenario, docmap, servers]);

  useEffect(() => {
    if (!ringing) return;
    const timer = setTimeout(() => setRinging(false), BELL_MS);
    return () => clearTimeout(timer);
  }, [ringing]);

  const open = (server: number) => (e: MouseEvent) => {
    lab.current?.switchTo(server);
    // After a click the next thing is to type. With the keyboard, Tab leads to the terminal.
    if (e.detail > 0) lab.current?.focus();
  };

  const here = view.at === null ? null : servers[view.at]!;
  return (
    <div className="play">
      <div className="lab-bar">
        <h1>{title}</h1>
        {servers.length > 1 && (
          <div className="switch" role="group" aria-label="Server">
            {servers.map((s, k) => (
              <button
                key={s.name}
                type="button"
                aria-pressed={view.at === k}
                disabled={state !== 'ready' || (view.waiting && view.at !== k)}
                onClick={open(k)}
              >
                {s.name}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          className="btn secondary small-btn"
          disabled={state !== 'ready'}
          onClick={() => setTranscript(lab.current?.transcript() ?? '')}
        >
          Transcript
        </button>
      </div>

      <section className="term" aria-label="Terminal" data-bell={ringing || undefined}>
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
    </div>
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
