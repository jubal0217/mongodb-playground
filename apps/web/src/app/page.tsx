import { Fragment } from 'react';
import Link from 'next/link';
import { scenarios } from '@playground/scenarios';
import { ProvIcon } from '../components/ProvIcon';
import { Blocks } from '../components/Words';
import { loadLabText } from '../lab/text';
import { lessonsFor } from '../lessons/lessons';
import { siteConfig } from '../site.config';

export default function HomePage() {
  const labs = scenarios.map(({ id, title, nodes, steps }) => ({
    id,
    title,
    servers: nodes.length === 1 ? '1 server' : `${nodes.length} servers`,
    lessons: lessonsFor(id),
    needed: steps.filter((s) => !s.read && !s.optional).length,
    ...loadLabText(
      id,
      title,
      steps.map((s) => s.id),
    ),
  }));
  return (
    <div className="stack">
      <section className="intro-text" aria-labelledby="h-home">
        <h1 id="h-home">{siteConfig.name}</h1>
        <p className="tagline">{siteConfig.tagline}</p>
        <p className="lede">
          Practice installing MongoDB 9.0 and deploying a replica set. You follow the official docs
          step by step in a simulated terminal.
        </p>
        <div className="lesson-do">
          <Link className="btn" href={`/play/${labs[0]!.id}`}>
            Start the first lab
          </Link>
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
                <Link href={`/play/${l.id}`}>{l.title}</Link>
              </h3>
              <Blocks blocks={l.goal} />
              <p className="muted small">
                {l.servers}, {l.needed} steps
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
