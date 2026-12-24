'use client';

import type { MouseEvent, ReactNode, RefObject } from 'react';
import { useEffect, useRef, useState } from 'react';
import type { StepInfo } from '../lab/steps';
import type { GuideView } from '../terminal/guide';
import { key } from '../terminal/place';
import type { LabNote } from '../terminal/session';
import { CheckIcon, ReadIcon } from './Icons';
import type { StepActions } from './StepCard';
import { Pips, StepCard } from './StepCard';

interface Props {
  steps: readonly StepInfo[];
  servers: readonly string[];
  guide: GuideView;
  note: LabNote | null;
  /** The summary of the finished lab, while it is open. */
  summary: ReactNode;
  actions: Omit<StepActions, 'open' | 'hint'> & {
    /** Returns true when the focus stays in the panel. */
    open(place: { step: string; server?: number }, e: MouseEvent): boolean;
    hint(): void;
    showSummary(): void;
  };
}

const CARD_GAP = 8;

const boxOf = (list: HTMLElement) => list.closest<HTMLElement>('[role="tabpanel"]')!;
/** Where the summary is. */
const scrollToTop = (list: HTMLElement) => boxOf(list).scrollTo({ top: 0, behavior: 'instant' });

/** How far the lab is: each step counts once for each of its servers. */
export function progressOf(steps: readonly StepInfo[], { done, next }: GuideView) {
  const needed = steps.filter((s) => s.number);
  const all = needed.reduce((sum, s) => sum + s.servers.length, 0);
  const ready = needed.reduce((sum, s) => sum + (done[s.id]?.length ?? 0), 0);
  const step = next && steps.find((s) => s.id === next.step)!;
  return { percent: Math.floor((100 * ready) / all), count: needed.length, step };
}

export function Steps({ steps, servers, guide, note, summary, actions }: Props) {
  const { open, next, hinted } = guide;
  const { percent, count, step: now } = progressOf(steps, guide);
  const list = useRef<HTMLOListElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const hintText = useRef<HTMLParagraphElement>(null);
  /** What to focus once the card has changed: the control that was used is gone. */
  const then = useRef<RefObject<HTMLElement | null> | null>(null);

  const place = key(open);
  /** What makes the card taller: its hint, a note, and the way on once it is done. */
  const grown = [hinted, note?.id, guide.done[open.step]?.includes(open.server)].join();
  const shown = useRef({ place, grown });
  const complete = guide.summary;
  useEffect(() => {
    if (shown.current.place !== place) scrollToCard(list.current!, 'top');
    else if (complete) scrollToTop(list.current!);
    else if (shown.current.grown !== grown) scrollToCard(list.current!, 'nearest');
    shown.current = { place, grown };
    then.current?.current?.focus({ preventScroll: true });
    then.current = null;
  }, [place, grown, complete]);

  const all: StepActions = {
    ...actions,
    open(to, e) {
      if (actions.open(to, e)) then.current = heading;
    },
    hint() {
      then.current = hintText;
      actions.hint();
    },
  };
  const row = (s: StepInfo) =>
    s.id === open.step ? (
      <StepCard
        key={s.id}
        step={s}
        steps={steps}
        servers={servers}
        guide={guide}
        note={note}
        heading={heading}
        hintText={hintText}
        actions={all}
      />
    ) : (
      <StepRow key={s.id} step={s} servers={servers} guide={guide} actions={all} />
    );
  return (
    <>
      <div className="progress">
        <p>
          {now ? (
            <>
              <b>
                Step {now.number} of {count}
              </b>
              {now.servers.length > 1 && ` on ${servers[next!.server]}`}
            </>
          ) : (
            <b>All {count} steps done</b>
          )}
        </p>
        <span className="muted small">{percent}% done</span>
        <span className="progress-bar" aria-hidden="true">
          <span style={{ width: `${percent}%` }} />
        </span>
      </div>
      {guide.built && !guide.summary && (
        <button type="button" className="btn next" onClick={actions.showSummary}>
          Lab complete: view the summary
        </button>
      )}
      {summary}
      <ol className="steps" role="list" ref={list}>
        {grouped(steps).map((part) =>
          Array.isArray(part) ? (
            <Group key={part[0]!.id} steps={part} guide={guide}>
              {part.map(row)}
            </Group>
          ) : (
            row(part)
          ),
        )}
      </ol>
    </>
  );
}

function StepRow({
  step,
  servers,
  guide,
  actions,
}: {
  step: StepInfo;
  servers: readonly string[];
  guide: GuideView;
  actions: StepActions;
}) {
  const done = step.servers.every((k) => guide.done[step.id]?.includes(k));
  const current = guide.next?.step === step.id;
  const read = !step.number && !step.group;
  return (
    <li aria-current={current ? 'step' : undefined}>
      <button
        type="button"
        className="step-row"
        disabled={!actions.ready}
        onClick={(e) => actions.open({ step: step.id }, e)}
      >
        <span className="mark" data-done={done || undefined}>
          {done ? (
            <>
              <CheckIcon />
              <span className="sr-only">Done: </span>
            </>
          ) : read ? (
            <>
              <ReadIcon />
              <span className="sr-only">To read: </span>
            </>
          ) : (
            step.number
          )}
        </span>
        <span>{step.title}</span>
        {step.servers.length > 1 && <Pips step={step} servers={servers} guide={guide} />}
      </button>
    </li>
  );
}

/** Optional steps in a row, folded up until the learner wants them. */
function Group({
  steps,
  guide,
  children,
}: {
  steps: readonly StepInfo[];
  guide: GuideView;
  children: ReactNode;
}) {
  const inside = steps.some((s) => s.id === guide.open.step);
  const [unfolded, setUnfolded] = useState(false);
  const done = steps.filter((s) => guide.done[s.id]).length;
  const shown = unfolded || inside;
  return (
    <li>
      <button
        type="button"
        className="step-row"
        aria-expanded={shown}
        onClick={() => !inside && setUnfolded(!unfolded)}
      >
        <span className="mark" data-done={done === steps.length || undefined}>
          {done === steps.length ? <CheckIcon /> : <Chevron />}
        </span>
        <span>
          {steps[0]!.group} <span className="muted">(optional)</span>
        </span>
        <span className="muted small">
          {done} of {steps.length} done
        </span>
      </button>
      {shown && (
        <ol className="steps" role="list">
          {children}
        </ol>
      )}
    </li>
  );
}

const Chevron = () => (
  <svg className="chevron" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" />
  </svg>
);

/** Steps, with a list in place of each run of steps that share a group. */
function grouped(steps: readonly StepInfo[]): (StepInfo | StepInfo[])[] {
  const parts: (StepInfo | StepInfo[])[] = [];
  for (const s of steps) {
    const last = parts.at(-1);
    if (!s.group) parts.push(s);
    else if (Array.isArray(last) && last[0]!.group === s.group) last.push(s);
    else parts.push([s]);
  }
  return parts;
}

/**
 * Scrolls the panel, which has its own scroll bar in a wide window: to put the open card at the
 * top, or only as far as it takes to see the end of it.
 */
function scrollToCard(list: HTMLElement, to: 'top' | 'nearest'): void {
  const box = boxOf(list);
  if (box.scrollHeight <= box.clientHeight) return;
  const card = list.querySelector('.step-card')!.getBoundingClientRect();
  const view = box.getBoundingClientRect();
  const top = card.top - view.top - CARD_GAP;
  const end = card.bottom - view.bottom + CARD_GAP;
  if (to === 'top') box.scrollBy({ top, behavior: 'instant' });
  else if (end > 0) box.scrollBy({ top: Math.min(top, end), behavior: 'instant' });
}
