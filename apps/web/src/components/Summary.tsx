'use client';

import Link from 'next/link';
import type { ReactNode, Ref } from 'react';
import type { StepInfo } from '../lab/steps';
import type { GuideView } from '../terminal/guide';
import { key } from '../terminal/place';
import { CapIcon, CheckIcon } from './Icons';
import type { LessonLink } from './LessonLinks';
import { LessonLinks } from './LessonLinks';
import { useCopy } from './useCopy';

export interface SummaryText {
  /** What the learner built. */
  built: ReactNode;
  tryNext: ReactNode;
  /** Every command of the lab, to copy. */
  script: string;
  nextLab: { href: string; title: string } | null;
  lessons: readonly LessonLink[];
}

interface Props {
  steps: readonly StepInfo[];
  servers: readonly string[];
  guide: GuideView;
  text: SummaryText;
  heading: Ref<HTMLHeadingElement>;
  /** The commands were copied, or the browser refused. */
  onCopy(ok: boolean): void;
  onClose(): void;
}

/** The dots that fly out of the emblem once, each in its own direction. */
const DOTS = 12;

/** What the finished lab came to: no score, only what was built and how. */
export function Summary(props: Props) {
  const { steps, servers, guide, text, heading, onCopy, onClose } = props;
  const [copied, copy] = useCopy();
  const built = guide.built!;
  const needed = steps.filter((s) => s.number);
  const pages = new Map(
    needed
      .flatMap((s) => s.sources)
      .filter((s) => s.kind === 'official' && s.href)
      .map((s) => [s.href!.split('#')[0]!, s.name.split(' › ')[0]!]),
  );
  return (
    <section className="summary" aria-labelledby="h-summary">
      <span className="summary-mark" aria-hidden="true">
        <CapIcon />
        {Array.from({ length: DOTS }, (_, k) => (
          <i key={k} style={{ rotate: `${(360 / DOTS) * k}deg` }} />
        ))}
      </span>
      <div>
        <h2 id="h-summary" ref={heading} tabIndex={-1}>
          Lab complete
        </h2>
        <p>{text.built}</p>
      </div>
      <p className="summary-proof">{built.proof}</p>
      <p className="muted small">
        {needed.length} steps, {built.commands} {built.commands === 1 ? 'command' : 'commands'}
      </p>
      <div className="summary-do">
        {text.nextLab && (
          <Link className="btn next" href={text.nextLab.href}>
            Next lab: {text.nextLab.title}
          </Link>
        )}
        <button type="button" className="btn secondary small-btn" onClick={onClose}>
          Back to the steps
        </button>
      </div>
      {text.tryNext && (
        <>
          <h3>Try next</h3>
          {text.tryNext}
        </>
      )}
      <h3>What finished each step</h3>
      <ol className="summary-steps" role="list">
        {needed.map((s) => (
          <li key={s.id}>
            <CheckIcon />
            <div>
              {s.title}
              <Finished step={s} servers={servers} did={guide.did} />
            </div>
          </li>
        ))}
      </ol>
      <button
        type="button"
        className="btn secondary small-btn"
        onClick={async () => onCopy(await copy(text.script))}
      >
        {copied === 'copied' ? 'Copied' : copied === 'failed' ? 'Not copied' : 'Copy all commands'}
      </button>
      <h3>Read about it</h3>
      <LessonLinks lessons={text.lessons} />
      <h3>Docs you followed</h3>
      <ul className="summary-docs" role="list">
        {[...pages].map(([href, name]) => (
          <li key={href}>
            <a href={href} target="_blank" rel="noopener">
              {name}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

const LONGEST = 90;
const short = (line: string) => {
  const text = line.replace(/\s*\n\s*/g, ' ');
  return text.length > LONGEST ? `${text.slice(0, LONGEST - 1)}…` : text;
};

/** The command that finished a step, once if it was the same on every server. */
function Finished({
  step,
  servers,
  did,
}: {
  step: StepInfo;
  servers: readonly string[];
  did: GuideView['did'];
}) {
  const lines = step.servers.map((server) => did[key({ step: step.id, server })] ?? '');
  const same = lines.every((l) => l === lines[0]);
  if (same)
    return lines[0] ? (
      <p>
        <code>{short(lines[0])}</code>
      </p>
    ) : null;
  return step.servers.map(
    (server, k) =>
      lines[k] && (
        <p key={server}>
          <span className="small">{servers[server]}:</span> <code>{short(lines[k])}</code>
        </p>
      ),
  );
}
