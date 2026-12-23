'use client';

import { useParams, useRouter } from 'next/navigation';
import { useOptimistic, useRef, useState, useTransition } from 'react';
import type { KeyboardEvent } from 'react';

export interface LabChoice {
  id: string;
  title: string;
  servers: number;
}

/** Letters typed within this time of each other look for one name. */
const TYPE_AHEAD_MS = 700;

/**
 * The lab you are in, and a list to go to another one: the select-only combobox of the WAI-ARIA
 * Authoring Practices. A native select would change labs on every arrow key.
 */
export function LabPicker({ labs }: { labs: LabChoice[] }) {
  const { scenario } = useParams<{ scenario: string }>();
  const router = useRouter();
  const [, startTransition] = useTransition();
  // The lab chosen, from the choice on: its page can take a while to come.
  const [chosen, setChosen] = useOptimistic(scenario);
  const here = Math.max(
    0,
    labs.findIndex((l) => l.id === chosen),
  );
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(here);
  const typed = useRef({ text: '', at: 0 });

  const show = (k: number) => {
    setActive(Math.min(Math.max(k, 0), labs.length - 1));
    setOpen(true);
  };
  const choose = (k: number) => {
    setOpen(false);
    if (k === here) return;
    const { id } = labs[k]!;
    startTransition(() => {
      setChosen(id);
      router.push(`/play/${id}`);
    });
  };
  const find = (letter: string, now: number) => {
    const old = now - typed.current.at < TYPE_AHEAD_MS ? typed.current.text : '';
    typed.current = { text: old + letter.toLowerCase(), at: now };
    const { text } = typed.current;
    const starts = (from: number) =>
      labs.findIndex((l, k) => k >= from && l.title.toLowerCase().startsWith(text));
    const from = text.length > 1 ? 0 : (open ? active : here) + 1;
    const k = starts(from) >= 0 ? starts(from) : starts(0);
    if (k >= 0) show(k);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey) return;
    const { key } = e;
    const letter = key.length === 1 && key !== ' ' && !e.altKey;
    // Tab moves on and leaves the lab as it is. In the pattern it would choose the active option,
    // but here that opens another page, and the focus would be lost with this one.
    if (key === 'Tab') return;
    if (letter) find(key, e.timeStamp);
    else if (!open) {
      if (!['ArrowDown', 'ArrowUp', 'Enter', ' ', 'Home', 'End'].includes(key)) return;
      show(key === 'Home' ? 0 : key === 'End' ? labs.length - 1 : here);
    } else if (key === 'ArrowDown') show(active + 1);
    else if (key === 'ArrowUp') {
      if (e.altKey) choose(active);
      else show(active - 1);
    } else if (key === 'Home') show(0);
    else if (key === 'End') show(labs.length - 1);
    else if (key === 'Enter' || key === ' ') choose(active);
    else if (key === 'Escape') setOpen(false);
    else return;
    e.preventDefault();
  };

  return (
    <div className="picker">
      <span id="picker-label" className="picker-label">
        Lab
      </span>
      <div className="picker-field">
        <div
          className="picker-box"
          role="combobox"
          tabIndex={0}
          aria-labelledby="picker-label"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls="picker-list"
          aria-activedescendant={open ? `lab-${labs[active]!.id}` : undefined}
          onClick={() => (open ? setOpen(false) : show(here))}
          onKeyDown={onKeyDown}
          onBlur={() => setOpen(false)}
        >
          <span>{labs[here]!.title}</span>
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </div>
        <ul id="picker-list" className="picker-list" role="listbox" aria-label="Lab" hidden={!open}>
          {labs.map((l, k) => (
            // The keyboard works from the combobox, which keeps the focus.
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events
            <li
              key={l.id}
              id={`lab-${l.id}`}
              role="option"
              aria-selected={k === here}
              data-active={k === active || undefined}
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => setActive(k)}
              onClick={() => choose(k)}
            >
              {l.title}{' '}
              <span className="muted small">
                {l.servers === 1 ? '1 server' : `${l.servers} servers`}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
