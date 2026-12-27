'use client';

import { useSyncExternalStore } from 'react';
import type { Progress, Settings, Stored } from './settings';
import { DEFAULTS, KEY, mark } from './settings';

let now: Settings | null = null;
const listeners = new Set<() => void>();

function read(): Settings {
  try {
    const { saved, labs, ...stored } = (JSON.parse(localStorage.getItem(KEY) ?? '{}') ??
      {}) as Stored;
    return { ...DEFAULTS, ...stored, labs: labsIn(saved, labs) };
  } catch {
    // The browser blocks storage, or the text there isn't ours.
    return DEFAULTS;
  }
}

function labsIn(ids: unknown, labs: unknown): Settings['labs'] {
  const named = Array.isArray(ids) ? ids.map((id) => [String(id), 'unknown'] as const) : [];
  const known = Object.entries(labs ?? {}).filter(([, at]) => at === 'unknown' || isProgress(at));
  return Object.fromEntries([...named, ...known]) as Settings['labs'];
}

function isProgress(at: unknown): at is Progress {
  const { step, percent } = (at ?? {}) as Partial<Progress>;
  return (step === null || typeof step === 'number') && typeof percent === 'number';
}

function apply(next: Settings): void {
  now = next;
  mark(next);
  for (const tell of listeners) tell();
}

export const settings = (): Settings => (now ??= read());

export function change(some: Partial<Settings>): void {
  apply({ ...settings(), ...some });
  try {
    localStorage.setItem(KEY, JSON.stringify(now));
  } catch {
    // Without storage they last as long as the page is open.
  }
}

/** Another tab of the site changed them, or the browser's data was cleared. */
const changedElsewhere = (e: StorageEvent) => {
  if (e.key === KEY || e.key === null) apply(read());
};

/** The browser's Back button shows a page as it was, and it missed what changed since. */
const shownAgain = (e: PageTransitionEvent) => {
  if (e.persisted) apply(read());
};

function subscribe(tell: () => void): () => void {
  if (!listeners.size) {
    addEventListener('storage', changedElsewhere);
    addEventListener('pageshow', shownAgain);
  }
  listeners.add(tell);
  return () => {
    listeners.delete(tell);
    if (listeners.size) return;
    removeEventListener('storage', changedElsewhere);
    removeEventListener('pageshow', shownAgain);
  };
}

export const useSettings = (): Settings =>
  useSyncExternalStore(subscribe, settings, () => DEFAULTS);
