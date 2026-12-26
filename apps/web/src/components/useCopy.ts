'use client';

import { useEffect, useState } from 'react';

const SHOWN_MS = 1500;

/**
 * Copies text, and says for a moment how that went. The browser can refuse, for example when the
 * page isn't allowed to write to the clipboard.
 */
export function useCopy(): [
  state: 'copied' | 'failed' | null,
  copy: (text: string) => Promise<boolean>,
] {
  const [state, setState] = useState<'copied' | 'failed' | null>(null);
  useEffect(() => {
    if (!state) return;
    const timer = setTimeout(() => setState(null), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = async (text: string) => {
    const ok = await navigator.clipboard.writeText(text).then(
      () => true,
      () => false,
    );
    setState(ok ? 'copied' : 'failed');
    return ok;
  };
  return [state, copy];
}
