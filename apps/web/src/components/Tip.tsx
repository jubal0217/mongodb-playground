'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** Time to go from an icon to its tip with the mouse, in milliseconds. */
const LINGER_MS = 200;
const GAP = 6;
const EDGE = 8;

const iconAt = (at: EventTarget | null) =>
  at instanceof Element ? at.closest<HTMLElement>('[data-tip]') : null;

/**
 * The name and the source of a provenance icon, for whoever points at it, reaches it with the
 * keyboard or taps it. One tip serves the whole page. A screen reader gets the same words from
 * the icon itself.
 */
export function Tip() {
  const [icon, setIcon] = useState<HTMLElement | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = (icon: HTMLElement | null) => {
      clearTimeout(timer);
      timer = undefined;
      setIcon(icon);
    };
    const hide = () => show(null);
    const events: Partial<{ [K in keyof DocumentEventMap]: (e: DocumentEventMap[K]) => void }> = {
      pointerover(e) {
        if (e.pointerType === 'touch') return;
        const icon = iconAt(e.target);
        if (icon) show(icon);
        else if (box.current?.contains(e.target as Node)) {
          clearTimeout(timer);
          timer = undefined;
        } else timer ??= setTimeout(hide, LINGER_MS);
      },
      focusin(e) {
        const at = e.target as HTMLElement;
        if (!at.matches(':focus-visible')) return;
        // In a link with words, the icon is a part of the link.
        show(iconAt(at) ?? at.closest('a')?.querySelector<HTMLElement>('[data-tip]') ?? null);
      },
      focusout: hide,
      click(e) {
        const icon = iconAt(e.target);
        show(icon?.matches('button') ? icon : null);
      },
      keydown(e) {
        if (e.key === 'Escape') hide();
      },
      wheel: hide,
      // The browser scrolls to an icon that the keyboard reaches.
      scroll: () => setIcon((icon) => (document.activeElement?.contains(icon) ? icon : null)),
    };
    const all = Object.entries(events) as [string, EventListener][];
    for (const [type, fn] of all) document.addEventListener(type, fn, true);
    return () => {
      clearTimeout(timer);
      for (const [type, fn] of all) document.removeEventListener(type, fn, true);
    };
  }, []);

  useLayoutEffect(() => {
    if (!icon) return;
    const place = () => {
      const at = icon.getBoundingClientRect();
      const { style, offsetWidth, offsetHeight } = box.current!;
      const { clientWidth } = document.documentElement;
      // Above the icon, so that the command beside it stays in view.
      const above = at.top - GAP - offsetHeight;
      style.left = `${Math.max(EDGE, Math.min(at.left, clientWidth - offsetWidth - EDGE))}px`;
      style.top = `${above >= EDGE ? above : at.bottom + GAP}px`;
    };
    place();
    document.addEventListener('scroll', place, true);
    return () => document.removeEventListener('scroll', place, true);
  }, [icon]);

  if (!icon) return null;
  return (
    <div ref={box} className="tip" aria-hidden="true">
      <b>{icon.dataset.tip}</b>
      {icon.dataset.source}
    </div>
  );
}
