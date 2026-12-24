'use client';

import { Fragment, useEffect, useState } from 'react';
import type { Row } from '../lab/rows';
import { CheckIcon, CopyIcon } from './Icons';
import { ProvIcon } from './ProvIcon';

const COPIED_MS = 1500;

interface Props {
  row: Row;
  /** The hint points at this command. */
  marked?: boolean;
  onCopy(text: string, byMouse: boolean): void;
}

/** A command to type, with where it comes from and a copy button. */
export function CommandRow({ row, marked, onCopy }: Props) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <li className="cmd" data-marked={marked || undefined}>
      {marked && <span className="cmd-hint">Hint</span>}
      <ProvIcon kind={row.kind} section={row.from} href={row.href} />
      <div className="cmd-box">
        <code>
          <Breakable text={row.text} />
        </code>
        <button
          type="button"
          className="cmd-copy"
          aria-label={copied ? 'Copied' : 'Copy the command'}
          title="Copy"
          onClick={async (e) => {
            await navigator.clipboard.writeText(row.text);
            setCopied(true);
            onCopy(row.text, e.detail > 0);
          }}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
        </button>
      </div>
    </li>
  );
}

/**
 * A command that wraps at its spaces, and in a long word only after a slash, a comma or a \n. The
 * browser alone would also break a flag after its dashes.
 */
const Breakable = ({ text }: { text: string }) =>
  text.split(/(\s+)/).map((word, k) =>
    /[-/]/.test(word) ? (
      <Fragment key={k}>
        {word.split(/(?<=\\n|[^/:]\/(?!\/)|,)/).map((part, i) => (
          <span key={i} className="cmd-word">
            {part}
          </span>
        ))}
      </Fragment>
    ) : (
      word
    ),
  );
