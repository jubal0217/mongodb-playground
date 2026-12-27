'use client';

import { usePathname, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { createContext, useContext, useState } from 'react';
import { change } from '../settings/store';

interface TourState {
  /** The lab on the page shows the tour. */
  on: boolean;
  /** The lab for the tour is still to come. */
  opening: boolean;
  start(): void;
  end(): void;
}

const Context = createContext<TourState>({
  on: false,
  opening: false,
  start() {},
  end() {},
});

export const useTour = () => useContext(Context);

const isLab = (path: string) => path.startsWith('/play/');

/** The tour runs in the lab that is open. From any other page it opens the first lab. */
export function TourProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname() ?? '/';
  const [on, setOn] = useState(false);
  const [last, setLast] = useState(path);
  if (path !== last) {
    setLast(path);
    // The learner went somewhere else: back from the lab, or before it had opened.
    if (!isLab(path)) setOn(false);
  }
  const start = () => {
    if (!isLab(path)) router.push('/play/install');
    setOn(true);
  };
  return (
    <Context value={{ on, opening: on && !isLab(path), start, end: () => setOn(false) }}>
      {children}
    </Context>
  );
}

/** The offer on a first visit, on every page. The styles show it (`data-tour`). */
export function Welcome() {
  const { opening, start } = useTour();
  return (
    <section className="welcome" aria-label="Welcome">
      <div className="wrap">
        <p>
          <b>New here?</b> A 1-minute tour shows you the lab, and what its three icons mean.
        </p>
        <button type="button" className="btn small-btn" onClick={start}>
          {opening ? 'Opening the lab…' : 'Take the tour'}
        </button>
        <button
          type="button"
          className="btn secondary small-btn"
          onClick={() => {
            change({ tour: 'skipped' });
            // The button is gone, and the page goes on here.
            document.getElementById('main')?.focus({ preventScroll: true });
          }}
        >
          Not now
        </button>
      </div>
    </section>
  );
}

/** For a lesson, after the learner said "Not now". */
export function NewHere() {
  const { start } = useTour();
  return (
    <p className="new-here small">
      New here?{' '}
      <button type="button" className="link-btn" onClick={start}>
        Take the 1-minute tour
      </button>{' '}
      of the lab.
    </p>
  );
}
