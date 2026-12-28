'use client';

import { useEffect, useId, useRef, useState } from 'react';

interface Props {
  question: string;
  /** What the button that resets says. */
  yes: string;
  /** The lab's title, for a screen reader, where there is more than one. */
  lab?: string;
  disabled?: boolean;
  onReset(): void;
}

/** A Reset button that asks first. */
export function ResetLab({ question, yes, lab, disabled, onReset }: Props) {
  const [asking, setAsking] = useState(false);
  const id = useId();
  const reset = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (asking) cancel.current?.focus();
  }, [asking]);

  if (!asking) {
    return (
      <button
        ref={reset}
        type="button"
        className="btn secondary small-btn"
        disabled={disabled}
        onClick={() => setAsking(true)}
      >
        Reset
        {lab && <span className="sr-only">: {lab}</span>}
      </button>
    );
  }
  const keep = () => {
    setAsking(false);
    // The button is back once React has drawn it.
    requestAnimationFrame(() => reset.current?.focus());
  };
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      className="confirm"
      role="group"
      aria-labelledby={id}
      onKeyDown={(e) => e.key === 'Escape' && keep()}
    >
      <span id={id}>{question}</span>
      <button
        type="button"
        className="btn small-btn"
        aria-describedby={id}
        onClick={() => {
          setAsking(false);
          onReset();
        }}
      >
        {yes}
      </button>
      <button
        ref={cancel}
        type="button"
        className="btn secondary small-btn"
        aria-describedby={id}
        onClick={keep}
      >
        Cancel
      </button>
    </div>
  );
}
