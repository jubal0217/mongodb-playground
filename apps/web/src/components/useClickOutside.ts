import type { MouseEvent, PointerEvent, RefObject } from 'react';
import { useRef } from 'react';

/**
 * Handlers for a modal dialog that closes on a click outside its content. A text selection that
 * ends outside doesn't count, and neither does the second click of a double click, which can be
 * the one that opened the dialog.
 */
export function useClickOutside(content: RefObject<HTMLElement | null>, close: () => void) {
  const pressed = useRef(false);
  const outside = (e: MouseEvent) => !content.current!.contains(e.target as Node);
  return {
    onPointerDown(e: PointerEvent) {
      pressed.current = outside(e);
    },
    onClick(e: MouseEvent) {
      if (e.detail === 1 && pressed.current && outside(e)) close();
    },
  };
}
