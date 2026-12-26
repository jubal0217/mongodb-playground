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
import type { SummaryText } from './Summary';
import { Summary } from './Summary';

interface Props {
  steps: readonly StepInfo[];
  servers: readonly string[];
  guide: GuideView;
  note: LabNote | null;
  /** The panel is open at this tab. */
  visible: boolean;
  summary: SummaryText;
  /** `open` and `hint` return true when the focus stays in the panel. */
  actions: Omit<StepActions, 'open' | 'hint'> & {
    open(place: { step: string; server?: number }, e: MouseEvent): boolean;
    hint(e: MouseEvent): boolean;
    showSummary(open: boolean): void;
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

export function Steps(props: Props) {
  const { steps, servers, guide, note, visible, summary, actions } = props;
  const { open, next, hinted } = guide;
  const { percent, count, step: now } = progressOf(steps, guide);
  const list = useRef<HTMLOListElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const hintText = useRef<HTMLParagraphElement>(null);
  const summaryHeading = useRef<HTMLHeadingElement>(null);
  /** What to focus once the card has changed: the control that was used is gone. */
  const then = useRef<RefObject<HTMLElement | null> | null>(null);

  const place = key(open);
  /** What makes the card taller: its hint, a note, and the way on once it is done. */
  const grown = [hinted, note?.id, guide.done[open.step]?.includes(open.server)].join();
  const summed = guide.summary === 'new';
  const shown = useRef({ place, grown, summed });
  useEffect(() => {
    // A panel out of view has nothing to scroll. What changed meanwhile is shown when it is back.
    if (!visible) return;
    if (summed && !shown.current.summed) scrollToTop(list.current!);
    else if (shown.current.place !== place) scrollToCard(list.current!, 'top');
    else if (shown.current.grown !== grown) scrollToCard(list.current!, 'nearest');
    shown.current = { place, grown, summed };
    then.current?.current?.focus({ preventScroll: true });
    then.current = null;
  }, [visible, place, grown, summed, guide.summary]);

  const all: StepActions = {
    ...actions,
    open(to, e) {
      if (actions.open(to, e)) then.current = heading;
    },
    hint(e) {
      if (actions.hint(e)) then.current = hintText;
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
      {guide.summary === 'closed' && (
        <button
          type="button"
          className="btn next"
          onClick={() => {
            then.current = summaryHeading;
            actions.showSummary(true);
          }}
        >
          Lab complete: view the summary
        </button>
      )}
      {guide.summary && guide.summary !== 'closed' && (
        <Summary
          steps={steps}
          servers={servers}
          guide={guide}
          text={summary}
          heading={summaryHeading}
          onCopy={(ok) => actions.copied(ok, false)}
          onClose={() => {
            then.current = heading;
            actions.showSummary(false);
          }}
        />
      )}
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
  const read = toRead(step);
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

/** Optional steps, or several to read, in one row until the learner wants them. */
function Group({
  steps,
  guide,
  children,
}: {
  steps: readonly StepInfo[];
  guide: GuideView;
  children: ReactNode;
}) {
  const { step } = guide.open;
  const inside = steps.some((s) => s.id === step);
  /** The learner's own choice. Folding it lasts until another step opens. */
  const [chosen, setChosen] = useState<{ shown: boolean; step: string } | null>(null);
  const folded = chosen && !chosen.shown && chosen.step === step;
  const shown = chosen?.shown || (inside && !folded);
  const { group } = steps[0]!;
  const done = steps.filter((s) => guide.done[s.id]).length;
  return (
    <li>
      <button
        type="button"
        className="step-row"
        aria-expanded={shown}
        onClick={() => setChosen({ shown: !shown, step })}
      >
        <span className="mark" data-done={done === steps.length || undefined}>
          {done === steps.length ? <CheckIcon /> : <Chevron />}
        </span>
        <span>
          {group ? (
            <>
              {group} <span className="muted">(optional)</span>
            </>
          ) : (
            'Before you start'
          )}
        </span>
        <span className="muted small">
          {group ? `${done} of ${steps.length} done` : `${steps.length} to read`}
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

const toRead = (s: StepInfo) => !s.number && !s.group;

/** Steps, with a list in place of each run of steps that share a group or are all to read. */
function grouped(steps: readonly StepInfo[]): (StepInfo | StepInfo[])[] {
  const runs: StepInfo[][] = [];
  for (const s of steps) {
    const last = runs.at(-1)?.[0];
    if (last && !s.number && !last.number && last.group === s.group) runs.at(-1)!.push(s);
    else runs.push([s]);
  }
  return runs.map((run) => (run[0]!.group || run.length > 1 ? run : run[0]!));
}

/**
 * Scrolls the panel, which has its own scroll bar in a wide window: to put the open card at the
 * top, or only as far as it takes to see the end of it.
 */
function scrollToCard(list: HTMLElement, to: 'top' | 'nearest'): void {
  const box = boxOf(list);
  if (box.scrollHeight <= box.clientHeight) return;
  // The card can be in a group that is folded up.
  const card = list.querySelector('.step-card')?.getBoundingClientRect();
  if (!card) return;
  const view = box.getBoundingClientRect();
  const top = card.top - view.top - CARD_GAP;
  const end = card.bottom - view.bottom + CARD_GAP;
  if (to === 'top') box.scrollBy({ top, behavior: 'instant' });
  else if (end > 0) box.scrollBy({ top: Math.min(top, end), behavior: 'instant' });
}
