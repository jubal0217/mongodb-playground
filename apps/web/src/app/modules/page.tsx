import type { Metadata } from 'next';
import Link from 'next/link';
import { LabLink } from '../../components/LabLink';
import { Blocks } from '../../components/Words';
import { stepsOf } from '../../lab/text';
import { modules } from '../../lessons/lessons';

export const metadata: Metadata = { title: 'Modules' };

export default function ModulesPage() {
  return (
    <div className="stack">
      <header className="page-head">
        <h1>Modules</h1>
        <p className="lede">
          Each module has lessons to read and labs to practise in. You can start with either.
        </p>
      </header>
      <ul className="modules" role="list">
        {modules().map((m) => (
          <li key={m.id}>
            <div>
              <h2>
                <Link href={`/modules/${m.id}`}>{m.title}</Link>
              </h2>
              <Blocks blocks={m.about} />
            </div>
            <div>
              <h3>{m.lessons.length > 1 ? 'Lessons' : 'Lesson'}</h3>
              <ol className="lesson-list" role="list">
                {m.lessons.map((l) => (
                  <li key={l.id}>
                    <Link href={l.href}>{l.title}</Link>
                    <span className="muted small">{l.minutes} min</span>
                  </li>
                ))}
              </ol>
            </div>
            <div>
              <h3>{m.labs.length > 1 ? 'Labs' : 'Lab'}</h3>
              <ol className="lesson-list" role="list">
                {m.labs.map((lab) => (
                  <li key={lab.id}>
                    <LabLink lab={lab.id}>{lab.title}</LabLink>
                    <span className="muted small">{stepsOf(lab)} steps</span>
                  </li>
                ))}
              </ol>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
