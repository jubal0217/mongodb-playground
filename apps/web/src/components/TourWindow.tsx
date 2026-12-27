'use client';

import type { ReactNode } from 'react';
import { useLayoutEffect, useRef, useState } from 'react';
import { CloseIcon } from './Icons';
import { IconKey } from './IconKey';

interface Stop {
  title: string;
  text: ReactNode;
  /** The parts of the lab it is about. */
  parts(): Element[];
  /** Where the card goes when there is room. */
  side: 'left' | 'under';
}

const all = (selector: string) => [...document.querySelectorAll(selector)];
/** The first of these that is on the page. */
const oneOf = (...selectors: string[]) =>
  selectors
    .map((s) => document.querySelector(s))
    .filter((el) => el !== null)
    .slice(0, 1);

const STOPS: Stop[] = [
  {
    title: 'The servers',
    text: (
      <>
        <p>
          Each card is a simulated server that runs Red Hat Enterprise Linux. It shows the state of
          MongoDB there. Nothing you do here can break a real machine.
        </p>
        <p>
          What you type runs on the server marked <b>Your session</b>. When a lab has several
          servers, select a card to go to that server.
        </p>
      </>
    ),
    parts: () => all('.cards > .card'),
    side: 'under',
  },
  {
    title: 'The lab panel',
    text: (
      <>
        <p>
          <b>Steps</b> says what to do next. You type the commands in the terminal, and a step gets
          a tick when it is done. If you are stuck, select <b>Need a hint?</b>
        </p>
        <p>
          <b>Notes</b> explains a command that went wrong, and <b>About</b> describes the lab.{' '}
          <b>Hide</b> gives the terminal the whole width.
        </p>
      </>
    ),
    parts: () => oneOf('.lab-panel'),
    side: 'left',
  },
  {
    title: 'Where a command comes from',
    text: (
      <>
        <p>Each step and command has an icon that says where it comes from:</p>
        <IconKey brief />
        <p>
          In a step, point at an icon to see its source. The <b>Guide</b> at the top of every page
          explains the icons too.
        </p>
      </>
    ),
    parts: () => oneOf('.step-card .cmd', '.step-card .step-head', '.lab-panel'),
    side: 'left',
  },
];

/** Between a part, its ring, the card and the edge of the window, in pixels. */
const RING = 6;
const GAP = 16;
const EDGE = 12;

/** Three stops over the lab. The page behind it is dimmed and out of reach, as in any dialog. */
export function TourWindow({ onEnd }: { onEnd: () => void }) {
  const [at, setAt] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<Element>(null);
  const finished = useRef(false);
  const { title, text, parts, side } = STOPS[at]!;
  const last = at === STOPS.length - 1;
  const close = () => dialog.current!.close();

  useLayoutEffect(() => {
    const el = dialog.current!;
    opener.current = document.activeElement;
    el.showModal();
    return () => el.close();
  }, []);

  useLayoutEffect(() => {
    const about = parts();
    const place = () => {
      const boxes = about.map((el) => el.getBoundingClientRect());
      put(ring.current!, card.current!, side, {
        left: Math.min(...boxes.map((b) => b.left)),
        top: Math.min(...boxes.map((b) => b.top)),
        right: Math.max(...boxes.map((b) => b.right)),
        bottom: Math.max(...boxes.map((b) => b.bottom)),
      });
    };
    about[0]?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    place();
    heading.current!.focus({ preventScroll: true });
    const resized = new ResizeObserver(place);
    for (const el of [document.body, ...about]) resized.observe(el);
    addEventListener('resize', place);
    addEventListener('scroll', place, true);
    return () => {
      resized.disconnect();
      removeEventListener('resize', place);
      removeEventListener('scroll', place, true);
    };
  }, [parts, side]);

  const ended = () => {
    onEnd();
    // The offer of the tour is gone by now, and so is a button on the page before this one.
    const back = opener.current;
    const there = back !== document.body && back?.getClientRects().length;
    const to = there && !finished.current ? back : document.getElementById('terminal');
    (to as HTMLElement | null)?.focus();
  };

  return (
    // The keyboard has Esc for this click.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={dialog}
      className="tour"
      aria-labelledby="h-tour"
      onClick={(e) => !card.current!.contains(e.target as Node) && close()}
      onClose={(e) => !e.currentTarget.open && ended()}
    >
      <div ref={ring} className="tour-ring" />
      <div ref={card} key={at} className="tour-card">
        <div className="dialog-head">
          <h2 ref={heading} id="h-tour" tabIndex={-1}>
            {title}
          </h2>
          <button type="button" className="icon-btn" aria-label="Close the tour" onClick={close}>
            <CloseIcon />
          </button>
        </div>
        {text}
        <div className="tour-do">
          <span className="muted small">
            {at + 1} of {STOPS.length}
          </span>
          {at > 0 && (
            <button type="button" className="btn secondary small-btn" onClick={() => setAt(at - 1)}>
              Back
            </button>
          )}
          <button
            type="button"
            className="btn small-btn"
            onClick={() => {
              if (!last) return setAt(at + 1);
              finished.current = true;
              close();
            }}
          >
            {last ? 'Go to the terminal' : 'Next'}
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** Puts the ring around the part, and the card beside it, inside the window. */
function put(
  ring: HTMLElement,
  card: HTMLElement,
  side: Stop['side'],
  part: { left: number; top: number; right: number; bottom: number },
): void {
  const { clientWidth, clientHeight } = document.documentElement;
  const { offsetWidth: width, offsetHeight: height } = card;
  const within = (at: number, size: number, room: number) =>
    Math.max(EDGE, Math.min(at, room - size - EDGE));

  const left = Math.max(part.left - RING, RING);
  const top = Math.max(part.top - RING, RING);
  ring.style.translate = `${left}px ${top}px`;
  ring.style.width = `${Math.min(part.right + RING, clientWidth - RING) - left}px`;
  ring.style.height = `${Math.min(part.bottom + RING, clientHeight - RING) - top}px`;

  const beside = part.left - GAP - width;
  const under = part.bottom + GAP;
  let x = (part.left + part.right - width) / 2;
  let y = part.top;
  if (side === 'left' && beside >= EDGE) x = beside;
  else y = under + height <= clientHeight - EDGE ? under : part.top - GAP - height;
  card.style.left = `${within(x, width, clientWidth)}px`;
  card.style.top = `${within(y, height, clientHeight)}px`;
}
