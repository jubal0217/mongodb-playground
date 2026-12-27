'use client';

import { useSyncExternalStore } from 'react';
import type { Settings } from './settings';
import { DEFAULTS, KEY, mark } from './settings';

let now: Settings | null = null;
const listeners = new Set<() => void>();

function read(): Settings {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    // On 27 December 2026 the site kept only the labs' ids.
    if (Array.isArray(stored?.saved))
      stored.saved = Object.fromEntries(stored.saved.map((id: string) => [id, 'unknown']));
    return { ...DEFAULTS, ...stored };
  } catch {
    // The browser blocks storage, or the text there isn't ours.
    return DEFAULTS;
  }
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
