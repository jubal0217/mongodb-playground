'use client';

import { Fragment } from 'react';
import type { Row } from '../lab/rows';
import { CheckIcon, CopyIcon } from './Icons';
import { ProvIcon } from './ProvIcon';
import { useCopy } from './useCopy';

interface Props {
  row: Row;
  /** The hint points at this command. */
  marked?: boolean;
  /** The command was copied, or the browser refused. */
  onCopy(ok: boolean, byMouse: boolean): void;
}

/** A command to type, with where it comes from and a copy button. */
export function CommandRow({ row, marked, onCopy }: Props) {
  const [state, copy] = useCopy();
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
          aria-label={
            state === 'copied' ? 'Copied' : state === 'failed' ? 'Not copied' : 'Copy the command'
          }
          title="Copy"
          onClick={async (e) => {
            const byMouse = e.detail > 0;
            onCopy(await copy(row.text), byMouse);
          }}
        >
          {state === 'copied' ? <CheckIcon /> : <CopyIcon />}
        </button>
      </div>
    </li>
  );
}

/** A word this long doesn't fit on a line of the panel, so it can also break where SPLIT says. */
const LONG = 40;
const SPLIT = /(?<=\\n|[^/:]\/(?!\/)|,)/;
/** Where the command itself writes a new line, it can break in a short word too. */
const NEWLINE = /(?<=\\n)/;

/**
 * A command that wraps at its spaces and after a \n, and in a long word also after a slash or a
 * comma. The browser alone would break a flag after its dashes too.
 */
const Breakable = ({ text }: { text: string }) =>
  text.split(/(\s+)/).map((word, k) =>
    /[-/]/.test(word) ? (
      <Fragment key={k}>
        {word.split(word.length > LONG ? SPLIT : NEWLINE).map((part, i) => (
          <span key={i} className="cmd-word">
            {part}
          </span>
        ))}
      </Fragment>
    ) : (
      word
    ),
  );
