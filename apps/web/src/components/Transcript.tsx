'use client';

import { useEffect, useRef, useState } from 'react';

/** The terminal's text in a dialog, to read, search or copy. Open while `text` isn't null. */
export function Transcript({ text, onClose }: { text: string | null; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (text !== null) dialog.current?.showModal();
  }, [text]);

  const copy = async () => {
    await navigator.clipboard.writeText(text ?? '');
    setCopied(true);
  };

  return (
    <dialog
      ref={dialog}
      className="transcript"
      aria-labelledby="h-transcript"
      onClose={() => {
        setCopied(false);
        onClose();
      }}
    >
      <h2 id="h-transcript">Transcript</h2>
      {/* The keyboard scrolls it only when it takes the focus. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <pre tabIndex={0} aria-label="What the terminal has shown">
        {text}
      </pre>
      <div className="transcript-do">
        <button type="button" className="btn secondary small-btn" onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </button>
        <button type="button" className="btn small-btn" onClick={() => dialog.current?.close()}>
          Close
        </button>
      </div>
    </dialog>
  );
}
