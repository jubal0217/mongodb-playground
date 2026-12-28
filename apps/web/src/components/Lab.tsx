'use client';

import '@xterm/xterm/css/xterm.css';
import type { ReactNode } from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DocmapEntry } from '@playground/docmap/schema';
import type { StepInfo } from '../lab/steps';
import { change, useSettings } from '../settings/store';
import type { LabView } from '../terminal/session';
import type { Lab as Running, LabPage, Saving } from '../terminal/start';
import { resetLab } from '../terminal/running';
import { claim } from '../terminal/storage';
import type { Tab } from './LabPanel';
import { LabPanel, Notes } from './LabPanel';
import { ResetLab } from './ResetLab';
import type { ServerName } from './ServerCards';
import { ServerCards } from './ServerCards';
import { Steps } from './Steps';
import type { SummaryText } from './Summary';
import { useTour } from './tour';
import { TourWindow } from './TourWindow';
import { Transcript } from './Transcript';
import { useHydrated } from './useHydrated';

interface Props {
  scenario: string;
  title: string;
  servers: ServerName[];
  docmap: DocmapEntry[];
  steps: StepInfo[];
  about: ReactNode;
  summary: SummaryText;
  /** What the page shows until the simulator has loaded: the lab as it starts. */
  start: LabView;
}

const BELL_MS = 150;
/** Messages kept in the page for screen readers. */
const KEPT = 20;

/** xterm.js and the simulator, once a page has loaded them. */
let loaded: typeof import('../terminal/start') | null = null;
/** The panel stays hidden or open from one lab to the next. */
let keepsHidden = false;

export function Lab(props: Props) {
  const { scenario, title, servers, docmap, steps, about, summary, start } = props;
  const box = useRef<HTMLDivElement>(null);
  const lab = useRef<Running>(null);
  const [view, setView] = useState(start);
  const tour = useTour();
  const [openTab, setTab] = useState<Tab>('steps');
  const [isHidden, setHidden] = useState(keepsHidden);
  // The tour is about the panel and its steps. After it, the panel is again as the learner left it.
  const tab = tour.on ? 'steps' : openTab;
  const hidden = isHidden && !tour.on;
  const { knowsNotes, labs } = useSettings();
  /** The note "View note" leads to. */
  const [toNote, setToNote] = useState<number | null>(null);
  const showButton = useRef<HTMLButtonElement>(null);
  const hideButton = useRef<HTMLButtonElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [saving, setSaving] = useState<Saving | null>(null);
  // One paragraph a message: a screen reader says each as it is added, two at once included.
  const [said, setSaid] = useState<{ n: number; text: string }[]>([]);
  const [ringing, setRinging] = useState(false);
  const [transcript, setTranscript] = useState<string | null>(null);
  const held = useRef<HTMLDivElement>(null);
  /** Counts the times the lab was opened again on this page. */
  const [round, setRound] = useState(0);
  /** The learner asked for the lab here, and types next. */
  const typesNext = useRef(false);
  const openAgain = () => {
    setSaving(null);
    setState('loading');
    setRound((n) => n + 1);
  };

  const messages = useRef(0);
  const announce = (text: string) => {
    const n = ++messages.current;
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
      saving(now) {
        setSaving(now);
        if (now !== 'saved') announce(SAVING[now]);
        if (now === 'elsewhere') lab.current = null;
      },
      outdated() {
        lab.current = null;
        openAgain();
      },
    };
    const show = (running: Running) => {
      lab.current = running;
      setState('ready');
      // The learner may have gone to the terminal before there was one.
      if (typesNext.current || document.activeElement?.id === 'terminal') running.focus();
      typesNext.current = false;
    };
    const load = async () => {
      // A tab opened in the background leaves the lab to the one in view.
      await inView();
      const found = claim(scenario).catch((e: unknown) => {
        console.error(e);
        return 'blocked' as const;
      });
      if (!loaded) {
        const start = await import('../terminal/start');
        await start.loadFont();
        loaded = start;
      }
      const lab = await found;
      if (!gone) show(loaded.openLab(scenario, docmap, page, lab));
    };
    let frame = 0;
    const running = loaded?.attachLab(scenario, page);
    if (running) show(running);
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

  const elsewhere = saving === 'elsewhere';
  useEffect(() => {
    // The terminal took the focus with it. The button doesn't get it: a space typed at this moment
    // would press it, and take the lab from the other tab.
    if (elsewhere && document.activeElement === document.body) held.current?.focus();
  }, [elsewhere]);

  const ready = state === 'ready' && !elsewhere;
  // Until a saved lab is back, `view` is the lab as it starts. In the built page too, before React
  // knows the settings.
  const known = useHydrated() && (state !== 'loading' || !labs[scenario]);
  const names = servers.map((s) => s.name);
  const here = view.at === null ? null : servers[view.at]!;
  const guide = view.guide!;
  const { count } = guide.progress;
  const now = guide.next && steps.find((s) => s.id === guide.next!.step)!;
  const unseen = view.notes.filter((n) => n.kind === 'mistake' && !n.seen);
  const notesShown = tab === 'notes' && !hidden;
  const stepsShown = tab === 'steps' && !hidden;

  useEffect(() => {
    if (!notesShown) return;
    lab.current?.sawNotes();
    if (view.notes.length && !knowsNotes) change({ knowsNotes: true });
  }, [notesShown, view.notes, knowsNotes]);

  useEffect(() => {
    if (stepsShown && !tour.on && guide.summary === 'new') lab.current?.showSummary(true);
  }, [stepsShown, tour.on, guide.summary]);

  const hide = (yes: boolean) => {
    keepsHidden = yes;
    setHidden(yes);
    // The button that was used goes away with this, and the other one takes its place.
    requestAnimationFrame(() => (yes ? showButton : hideButton).current?.focus());
  };
  /** After a click the next thing is to type. With the keyboard, the focus stays in the panel. */
  const toTerminal = (byMouse: boolean) => {
    if (byMouse) lab.current?.focus();
  };
  return (
    <div className="lab" data-guess={elsewhere ? 'elsewhere' : !known || undefined}>
      <h1 className="sr-only">{title}</h1>
      <div className="lab-do">
        {saving && !elsewhere && (
          <p className={`saving small ${saving === 'saved' ? 'muted' : ''}`}>{SAVING[saving]}</p>
        )}
        <ResetLab
          // Its question goes away with the lab.
          key={ready ? 'on' : 'off'}
          question="Start this lab again? What you did in it is lost."
          yes="Start again"
          disabled={!ready}
          onReset={() => {
            lab.current = null;
            resetLab(scenario);
            setSaid([]);
            announce('The lab started again.');
            typesNext.current = true;
            openAgain();
          }}
        />
        <button
          type="button"
          className="btn secondary small-btn"
          disabled={!ready}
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
        ready={ready}
        onOpen={(server, e) => {
          lab.current?.switchTo(server);
          toTerminal(e.detail > 0);
        }}
      />

      {hidden && (
        // "Skip to the steps" lands here while they are hidden.
        <div className="strip" id="lab-panel">
          <p>
            {now ? (
              <>
                <b>
                  Step {now.number} of {count}
                  {now.servers.length > 1 && ` on ${names[guide.next!.server]}`}:
                </b>{' '}
                {now.title}
              </>
            ) : (
              <>
                <b>Lab complete.</b> The summary is in Steps.
              </>
            )}
          </p>
          {unseen.length > 0 && (
            <span className="muted small">
              {unseen.length} new {unseen.length === 1 ? 'note' : 'notes'}
            </span>
          )}
          <button
            ref={showButton}
            type="button"
            className="btn secondary small-btn"
            onClick={() => hide(false)}
          >
            Show the steps
          </button>
        </div>
      )}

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
          {elsewhere && (
            <div className="term-wait" ref={held} tabIndex={-1}>
              <p>{SAVING.elsewhere}</p>
              <button
                type="button"
                className="btn small-btn"
                onClick={() => {
                  typesNext.current = true;
                  openAgain();
                }}
              >
                Continue here
              </button>
            </div>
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

      <LabPanel
        tab={tab}
        unseen={unseen.length}
        complete={guide.summary === 'new'}
        hidden={hidden}
        hideButton={hideButton}
        notesTip={unseen.length > 0 && !notesShown && !knowsNotes}
        onKnowsNotes={(byMouse) => {
          change({ knowsNotes: true });
          toTerminal(byMouse);
        }}
        onTab={(to) => {
          setTab(to);
          setToNote(null);
        }}
        onHide={() => hide(true)}
      >
        {{
          steps: (
            <Steps
              steps={steps}
              servers={names}
              guide={guide}
              note={unseen.find((n) => n.id === view.fresh) ?? null}
              visible={stepsShown}
              summary={summary}
              actions={{
                ready,
                open(place, e) {
                  lab.current?.openStep(place);
                  const byMouse = e.detail > 0;
                  toTerminal(byMouse);
                  if (byMouse)
                    announce(
                      spoken(
                        steps.find((s) => s.id === place.step)!,
                        count,
                      ),
                    );
                  return !byMouse;
                },
                hint(e) {
                  const text = lab.current?.askHint();
                  const byMouse = e.detail > 0;
                  toTerminal(byMouse);
                  if (byMouse && text) announce(text);
                  return !byMouse;
                },
                copied(ok, byMouse) {
                  announce(ok ? 'Copied.' : 'The browser did not let the page copy.');
                  toTerminal(byMouse);
                },
                viewNote(id) {
                  setToNote(id);
                  setTab('notes');
                },
                showSummary: (open) => lab.current?.showSummary(open),
              }}
            />
          ),
          notes: <Notes notes={view.notes} servers={names} focus={toNote} />,
          about,
        }}
      </LabPanel>
      <Transcript text={transcript} onClose={() => setTranscript(null)} />
      {tour.on && <TourWindow onEnd={tour.end} />}
    </div>
  );
}

const SAVING: Record<Saving, string> = {
  saved: 'Saved in this browser',
  full: 'Not saved: this browser has no room left for the lab.',
  blocked: "Not saved: the site can't use this browser's storage.",
  late: "Not saved: the browser's storage didn't answer. Reload the page to try again.",
  slow: "Not saved yet: the browser's storage doesn't answer.",
  changed: 'This lab has changed since you were here, so it starts from the beginning.',
  elsewhere: 'You opened or reset this lab in another tab, so it stopped here.',
};

const inView = () =>
  new Promise<void>((resolve) => {
    if (document.visibilityState !== 'hidden') resolve();
    else document.addEventListener('visibilitychange', () => resolve(), { once: true });
  });

/** A step's card for someone who can't see it, when the focus goes to the terminal instead. */
const spoken = ({ number, title, spoken: say }: StepInfo, count: number): string =>
  `${number ? `Step ${number} of ${count}: ` : ''}${title}. ${say}`;
