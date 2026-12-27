'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** Time to go from an icon to its tip with the mouse, in milliseconds. */
const LINGER_MS = 200;
const GAP = 6;
const EDGE = 8;

const iconAt = (at: EventTarget | null) =>
  at instanceof Element ? at.closest<HTMLElement>('[data-tip]') : null;

/**
 * The name and the source of a provenance icon, for whoever points at it or reaches it with the
 * keyboard. A tap shows it too, unless the icon is a link. One tip serves the whole page. A screen
 * reader gets the same words from the icon itself.
 */
export function Tip() {
  const [icon, setIcon] = useState<HTMLElement | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let shown: HTMLElement | null = null;
    /** The icon the mouse is on. */
    let under: HTMLElement | null = null;
    const show = (icon: HTMLElement | null) => {
      clearTimeout(timer);
      timer = undefined;
      shown = icon;
      setIcon(icon);
    };
    const hide = () => show(null);
    /** The keyboard is on the icon, or on the link it is in. */
    const held = () => {
      const at = document.activeElement;
      return !!shown && !!at?.contains(shown) && at.matches(':focus-visible');
    };
    const events: Partial<{ [K in keyof DocumentEventMap]: (e: DocumentEventMap[K]) => void }> = {
      pointerover(e) {
        if (e.pointerType === 'touch') return;
        const icon = iconAt(e.target);
        // From one part of an icon to another: after Esc its tip stays away.
        if (icon && icon === under) return;
        under = icon;
        if (icon) show(icon);
        else if (box.current?.contains(e.target as Node)) {
          clearTimeout(timer);
          timer = undefined;
        } else if (!held()) timer ??= setTimeout(hide, LINGER_MS);
      },
      pointerout(e) {
        // Out of the window.
        if (e.relatedTarget) return;
        under = null;
        if (!held()) hide();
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
      scroll() {
        // The panel scrolls to an icon that the keyboard reaches, and to a step that opens.
        if (!held() && !shown?.matches(':hover')) hide();
      },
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
    const place = () => put(box.current!, icon);
    place();
    document.addEventListener('scroll', place, true);
    return () => document.removeEventListener('scroll', place, true);
  }, [icon]);

  if (!icon) return null;
  return (
    <div ref={box} className="icon-tip" aria-hidden="true">
      <b>{icon.dataset.tip}</b>
      {icon.dataset.source}
    </div>
  );
}

/**
 * Beside the icon of a command, at the left, so that the commands above and below stay in reach.
 * Elsewhere, or without the room for that, above the icon, or else under it.
 */
function put(tip: HTMLElement, icon: HTMLElement): void {
  const at = icon.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = tip;
  const right = document.documentElement.clientWidth - width - EDGE;
  const beside = at.left - GAP - width;
  const above = at.top - GAP - height;
  let x = Math.max(EDGE, Math.min(at.left, right));
  let y = above >= EDGE ? above : at.bottom + GAP;
  if (icon.closest('.cmd') && beside >= EDGE) {
    x = beside;
    y = at.top;
  }
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}
