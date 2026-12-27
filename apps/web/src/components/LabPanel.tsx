'use client';

import type { KeyboardEvent, ReactNode, Ref } from 'react';
import { useEffect, useRef } from 'react';
import type { LabNote } from '../terminal/session';
import { CheckIcon } from './Icons';

export type Tab = 'steps' | 'notes' | 'about';

const TABS: { id: Tab; label: string }[] = [
  { id: 'steps', label: 'Steps' },
  { id: 'notes', label: 'Notes' },
  { id: 'about', label: 'About' },
];

interface Props {
  tab: Tab;
  /** Mistakes the learner hasn't had in view. */
  unseen: number;
  /** The lab is complete, and its summary hasn't been in view. */
  complete: boolean;
  hidden: boolean;
  hideButton: Ref<HTMLButtonElement>;
  /** Says once what the Notes tab is for. */
  notesTip: boolean;
  children: Record<Tab, ReactNode>;
  onTab(tab: Tab): void;
  onHide(): void;
  onKnowsNotes(byMouse: boolean): void;
}

/** Steps, Notes and About beside the terminal: the tabs of the WAI-ARIA Authoring Practices. */
export function LabPanel(props: Props) {
  const { tab, unseen, complete, hidden, hideButton, notesTip, children } = props;
  const { onTab, onHide, onKnowsNotes } = props;
  const tabs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const onKeyDown = (e: KeyboardEvent) => {
    const at = TABS.findIndex((t) => t.id === tab);
    const to = {
      ArrowRight: (at + 1) % TABS.length,
      ArrowLeft: (at + TABS.length - 1) % TABS.length,
      Home: 0,
      End: TABS.length - 1,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const { id } = TABS[to]!;
    onTab(id);
    tabs.current[id]!.focus();
  };
  return (
    <section
      className="lab-panel"
      id={hidden ? undefined : 'lab-panel'}
      aria-label="Lab panel"
      hidden={hidden}
    >
      <div className="lab-tabs">
        <div role="tablist" aria-label="Lab panel" tabIndex={-1} onKeyDown={onKeyDown}>
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              ref={(el) => void (tabs.current[id] = el)}
              type="button"
              role="tab"
              id={`tab-${id}`}
              aria-selected={tab === id}
              aria-controls={`panel-${id}`}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => onTab(id)}
            >
              {label}
              {id === 'notes' && unseen > 0 && (
                <span className="count">
                  {unseen}
                  <span className="sr-only"> new</span>
                </span>
              )}
              {id === 'steps' && complete && (
                <span className="tab-done">
                  <CheckIcon />
                  <span className="sr-only">lab complete</span>
                </span>
              )}
            </button>
          ))}
        </div>
        <button ref={hideButton} type="button" className="btn secondary small-btn" onClick={onHide}>
          Hide
        </button>
      </div>
      {notesTip && (
        <div className="notes-tip">
          <p>
            <b>Notes</b> explains a command that went wrong.
          </p>
          <button
            type="button"
            className="btn secondary small-btn"
            onClick={(e) => {
              // The button goes away with the tip.
              tabs.current[tab]!.focus();
              onKnowsNotes(e.detail > 0);
            }}
          >
            OK
          </button>
        </div>
      )}
      {TABS.map(({ id }) => (
        <div
          key={id}
          className="lab-tab"
          role="tabpanel"
          id={`panel-${id}`}
          aria-labelledby={`tab-${id}`}
          hidden={tab !== id}
          // The keyboard scrolls it only when it takes the focus.
          tabIndex={0}
        >
          {children[id]}
        </div>
      ))}
    </section>
  );
}

/** What the lab has to say about commands, newest first. */
export function Notes({
  notes,
  servers,
  focus,
}: {
  notes: readonly LabNote[];
  servers: readonly string[];
  /** The note to go to, after "View note". */
  focus: number | null;
}) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (focus !== null) list.current?.querySelector<HTMLElement>(`[data-note="${focus}"]`)?.focus();
  }, [focus]);
  if (!notes.length) {
    return <p className="muted">When a command needs explaining, a note shows up here.</p>;
  }
  return (
    <ul className="notes" role="list" ref={list}>
      {notes.map((n) => (
        <li key={n.id} data-note={n.id} tabIndex={-1}>
          <p className="note-head">
            <span className="chip">{n.kind === 'mistake' ? 'Mistake' : 'Tip'}</span>
            {servers.length > 1 && (
              <span className="muted small">
                {n.server === null ? 'Your laptop' : servers[n.server]}
              </span>
            )}
          </p>
          <p>{n.text}</p>
        </li>
      ))}
    </ul>
  );
}
