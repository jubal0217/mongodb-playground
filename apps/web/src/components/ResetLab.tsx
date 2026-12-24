'use client';

import { useEffect, useRef, useState } from 'react';

/** Starts the lab again from the beginning, after asking. */
export function ResetLab({ disabled, onReset }: { disabled: boolean; onReset: () => void }) {
  const [asking, setAsking] = useState(false);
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
      aria-labelledby="reset-question"
      onKeyDown={(e) => e.key === 'Escape' && keep()}
    >
      <span id="reset-question">Start this lab again? What you did in it is lost.</span>
      <button
        type="button"
        className="btn small-btn"
        aria-describedby="reset-question"
        onClick={() => {
          setAsking(false);
          onReset();
        }}
      >
        Start again
      </button>
      <button
        ref={cancel}
        type="button"
        className="btn secondary small-btn"
        aria-describedby="reset-question"
        onClick={keep}
      >
        Cancel
      </button>
    </div>
  );
}
