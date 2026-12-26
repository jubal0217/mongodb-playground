'use client';

import type { MouseEvent, Ref } from 'react';
import type { GuideView, Place } from '../terminal/guide';
import type { Row } from '../lab/rows';
import type { Source, StepInfo } from '../lab/steps';
import type { LabNote } from '../terminal/session';
import { CommandRow } from './CommandRow';
import { CheckIcon } from './Icons';
import { ProvIcon } from './ProvIcon';

export interface StepActions {
  /** The simulator has loaded, so buttons that need it work. */
  ready: boolean;
  open(place: { step: string; server?: number }, e: MouseEvent): void;
  hint(e: MouseEvent): void;
  copied(ok: boolean, byMouse: boolean): void;
  viewNote(id: number): void;
}

interface Props {
  step: StepInfo;
  steps: readonly StepInfo[];
  servers: readonly string[];
  guide: GuideView;
  /** A mistake in the last command. */
  note: LabNote | null;
  heading: Ref<HTMLHeadingElement>;
  hintText: Ref<HTMLParagraphElement>;
  actions: StepActions;
}

const same = (a: Place, b: Place) => a.step === b.step && a.server === b.server;

/** The step that is open: what to do, on which server, and what comes next once it is done. */
export function StepCard(props: Props) {
  const { step, steps, servers, guide, note, heading, hintText, actions } = props;
  const { open, hint, hinted } = guide;
  const done = !!guide.done[step.id]?.includes(open.server);
  const read = !step.number && !step.group;
  const current = hint && same(hint, open) ? hint : null;
  const rows = step.rows[open.server] ?? [];

  const first = current?.first ?? null;
  // The commands to type once the terminal is where the step needs it.
  const type = first && !current!.move ? [] : (current?.type ?? []);
  const marked = hinted && !first ? type[0]?.text : undefined;
  // After a mistake the hint can have other commands than the step. They take the step's place.
  const others = hinted && !rows.some((r) => r.text === type[0]?.text) ? type : [];

  const onServer = step.servers.length > 1 || (servers.length > 1 && !read);
  const next = hint && !same(hint, open) ? hint : null;
  return (
    <li
      className="step-card"
      aria-current={guide.next && same(guide.next, open) ? 'step' : undefined}
    >
      <div className="step-head">
        <h2 ref={heading} tabIndex={-1}>
          {step.number && `${step.number}. `}
          {step.title}
        </h2>
        <ProvIcon {...iconOf(step.sources[0]!)} />
      </div>
      {(onServer || done || step.group) && (
        <p className="step-meta">
          {onServer && <span>On {servers[open.server]}</span>}
          {step.group && <span className="muted">Optional</span>}
          {done && (
            <span className="done-tag">
              <CheckIcon />
              Done
            </span>
          )}
          {step.servers.length > 1 && <Pips step={step} servers={servers} guide={guide} />}
        </p>
      )}
      <p className="step-say">{step.say}</p>
      {first && (
        <div className="step-first">
          <p>
            <b>First:</b> {first.text}
          </p>
          {current!.move && <Commands rows={[current!.move]} actions={actions} />}
        </div>
      )}
      {rows.length > 0 && !others.length && (
        <Commands rows={rows} marked={marked} actions={actions} />
      )}
      {current &&
        (hinted ? (
          <div className="step-hint">
            <p ref={hintText} tabIndex={-1}>
              <b>Hint:</b> {others.length ? current.text : current.text.replace(/:$/, '.')}
            </p>
            {others.length > 0 && <Commands rows={others} marked={marked} actions={actions} />}
          </div>
        ) : (
          <button
            type="button"
            className="btn secondary small-btn"
            disabled={!actions.ready}
            onClick={actions.hint}
          >
            Need a hint?
          </button>
        ))}
      {note && (
        <p className="step-note">
          <span>
            <b>Note:</b> {firstSentence(note.text)}
          </span>{' '}
          <button type="button" className="link-btn" onClick={() => actions.viewNote(note.id)}>
            View note
          </button>
        </p>
      )}
      <details key={step.id} className="step-why">
        <summary>Why</summary>
        {step.why}
        <Sources sources={step.sources} />
      </details>
      {next && (
        <button
          type="button"
          className={done ? 'btn next' : 'btn secondary small-btn'}
          disabled={!actions.ready}
          onClick={(e) => actions.open(next, e)}
        >
          {done ? 'Next step: ' : 'Go to the current step: '}
          {steps.find((s) => s.id === next.step)!.title}
          {steps.find((s) => s.id === next.step)!.servers.length > 1 &&
            ` on ${servers[next.server]}`}
        </button>
      )}
    </li>
  );
}

function Commands({
  rows,
  marked,
  actions,
}: {
  rows: readonly Row[];
  marked?: string;
  actions: StepActions;
}) {
  return (
    <ul className="cmds" role="list">
      {rows.map((r) => (
        <CommandRow key={r.text} row={r} marked={r.text === marked} onCopy={actions.copied} />
      ))}
    </ul>
  );
}

/** Which of a step's servers it is done on. */
export function Pips({
  step,
  servers,
  guide,
}: {
  step: StepInfo;
  servers: readonly string[];
  guide: GuideView;
}) {
  const on = guide.done[step.id] ?? [];
  const names = (ks: number[]) => ks.map((k) => servers[k]).join(', ');
  const words = on.length ? `Done on ${names(on)}` : 'Not done on any server yet';
  return (
    <span className="pips" role="img" aria-label={words} title={words}>
      {step.servers.map((k) => (
        <span key={k} data-on={on.includes(k) || undefined}>
          {on.includes(k) ? <CheckIcon /> : k}
        </span>
      ))}
    </span>
  );
}

const iconOf = (s: Source) => ({ kind: s.kind, section: s.name, href: s.href });

function Sources({ sources }: { sources: readonly Source[] }) {
  return (
    <>
      <h3>Where it comes from</h3>
      <ul className="sources" role="list">
        {sources.map((s) => (
          <li key={s.name}>
            <ProvIcon kind={s.kind} />
            <div>
              {s.href ? (
                <a href={s.href} target="_blank" rel="noopener">
                  {s.name}
                </a>
              ) : (
                s.name
              )}
              {s.note && <span className="muted"> {s.note}</span>}
              {s.quote && (
                <figure>
                  <pre>{s.quote.trimEnd()}</pre>
                  <figcaption className="muted">
                    The docs&apos; text, © MongoDB, Inc.,{' '}
                    <a
                      href="https://creativecommons.org/licenses/by-nc-sa/3.0/us/"
                      target="_blank"
                      rel="noopener"
                    >
                      CC BY-NC-SA 3.0 US
                    </a>
                  </figcaption>
                </figure>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

const firstSentence = (text: string): string => /^.*?[.!?](?=\s|$)/s.exec(text)?.[0] ?? text;
