import { Fragment } from 'react';
import Link from 'next/link';
import { scenarios } from '@playground/scenarios';
import { LabLink } from '../components/LabLink';
import { GoOn, StepReached } from '../components/LabProgress';
import { ProvIcon } from '../components/ProvIcon';
import { Blocks } from '../components/Words';
import { loadLabText, sizeOf, stepsOf } from '../lab/text';
import { lessonsFor } from '../lessons/lessons';
import { siteConfig } from '../site.config';

export default function HomePage() {
  const labs = scenarios.map((lab) => ({
    id: lab.id,
    title: lab.title,
    size: sizeOf(lab),
    steps: stepsOf(lab),
    goal: loadLabText(lab).goal,
    lessons: lessonsFor(lab.id),
  }));
  return (
    <div className="stack">
      <section className="intro-text" aria-labelledby="h-home">
        <h1 id="h-home">{siteConfig.name}</h1>
        <p className="tagline">{siteConfig.tagline}</p>
        <p className="lede">
          Practise what it takes to run MongoDB 9.0 on Linux servers: install it, set it up, add
          users, tune the system and deploy a replica set. You follow the official docs step by step
          in a simulated terminal.
        </p>
        <div className="lesson-do">
          <GoOn labs={labs.map(({ id, title }) => ({ id, title }))} />
          <Link className="btn secondary" href="/modules">
            Read the lessons
          </Link>
        </div>
      </section>

      <section aria-labelledby="h-labs">
        <div className="section-head">
          <h2 id="h-labs">Labs</h2>
        </div>
        <ul className="labs" role="list">
          {labs.map((l) => (
            <li key={l.id}>
              <h3>
                <LabLink lab={l.id}>{l.title}</LabLink>
              </h3>
              <Blocks blocks={l.goal} />
              <p className="muted small">
                {l.size}
                <StepReached lab={l.id} steps={l.steps} />
              </p>
              <p>
                Read about it:{' '}
                {l.lessons.map((lesson, k) => (
                  <Fragment key={lesson.id}>
                    {k > 0 && ', '}
                    <Link href={lesson.href}>{lesson.title}</Link>
                  </Fragment>
                ))}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="h-how">
        <div className="section-head">
          <h2 id="h-how">How it works</h2>
        </div>
        <ol className="how">
          <li>
            <h3>Type in a simulated terminal</h3>
            <p className="muted">
              The labs&apos; commands answer as they do on a real server, and nothing you type can
              break a real machine.
            </p>
          </li>
          <li>
            <h3>Follow one step at a time</h3>
            <p className="muted">
              The steps are in the docs&apos; order. Each one has a reason, and a hint when there is
              something to type.
            </p>
          </li>
          <li>
            <h3>Check where a command comes from</h3>
            <ul className="keys" role="list">
              <li>
                <ProvIcon kind="official" showLabel />
              </li>
              <li>
                <ProvIcon kind="extra" showLabel />
              </li>
              <li>
                <ProvIcon kind="lab" showLabel />
              </li>
            </ul>
          </li>
        </ol>
      </section>
    </div>
  );
}
