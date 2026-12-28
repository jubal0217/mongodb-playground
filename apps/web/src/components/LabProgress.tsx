'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useRef } from 'react';
import type { Progress } from '../settings/settings';
import { useSettings } from '../settings/store';
import { deleteLab } from '../terminal/running';
import { LabLink } from './LabLink';
import { ResetLab } from './ResetLab';
import { useHydrated } from './useHydrated';

/** What the pages outside a lab say of the learner's own labs. */

/** Undefined for a lab without a saved copy. */
function useProgress(lab: string): Progress | 'unknown' | undefined {
  return useSettings().labs[lab];
}

/** Hides a guess of the built page until the browser's own data is known. */
const useGuess = () => (useHydrated() ? '' : 'guess');

/** "Step 5 of 8" after the size of a lab that was started. */
export function StepReached({ lab, steps }: { lab: string; steps: number }) {
  const at = useProgress(lab);
  return (
    at && (
      <>
        . <b className="reached">{words(at, steps)}</b>
      </>
    )
  );
}

const words = (at: Progress | 'unknown', steps: number) =>
  at === 'unknown'
    ? 'Started'
    : at.step === null
      ? 'Complete'
      : `Step ${at.step} of ${steps}${at.server ? ` on ${at.server}` : ''}`;

/** The home page's first button: to the lab used last, or to the next one to start. */
export function GoOn({ labs }: { labs: { id: string; title: string }[] }) {
  const known = useSettings().labs;
  const guess = useGuess();
  const last = Object.entries(known)
    .filter(([, at]) => at === 'unknown' || at.step !== null)
    .map(([id]) => labs.find((l) => l.id === id))
    .findLast(Boolean);
  const next = labs.findIndex(({ id }) => !known[id]);
  const [lab, text] = last
    ? [last.id, `Continue: ${last.title}`]
    : [labs[next]?.id, next ? 'Start the next lab' : 'Start the first lab'];
  return lab ? (
    <LabLink className={`btn ${guess}`} lab={lab}>
      {text}
    </LabLink>
  ) : (
    <Link className={`btn ${guess}`} href="/play">
      Go to your labs
    </Link>
  );
}

export interface LabInfo {
  id: string;
  title: string;
  goal: ReactNode;
  size: string;
  steps: number;
}

/** A lab in the list of the playground, with the way into it. */
export function LabItem({ id, title, goal, size, steps }: LabInfo) {
  const at = useProgress(id);
  const guess = useGuess();
  const open = useRef<HTMLAnchorElement>(null);
  const { step, percent } = typeof at === 'object' ? at : { step: 1, percent: 0 };
  return (
    <li>
      <h2>
        <LabLink lab={id}>{title}</LabLink>
      </h2>
      {goal}
      <p className="muted small">{size}</p>
      <div className={`lab-at ${guess}`}>
        <b>{at ? words(at, steps) : 'Not started'}</b>
        <span className="progress-bar" aria-hidden="true">
          <span style={{ width: `${percent}%` }} />
        </span>
        <div className="lesson-do">
          <LabLink ref={open} className="btn small-btn" lab={id}>
            {!at ? 'Start' : step === null ? 'Open' : 'Continue'}
            <span className="sr-only">: {title}</span>
          </LabLink>
          {at && (
            <ResetLab
              question="Reset this lab? What you did in it is lost."
              yes="Reset"
              lab={title}
              onReset={() => {
                deleteLab(id);
                // It is back once React has drawn it.
                requestAnimationFrame(() => open.current?.focus());
              }}
            />
          )}
        </div>
      </div>
    </li>
  );
}
