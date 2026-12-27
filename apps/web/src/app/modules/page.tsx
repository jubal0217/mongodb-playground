import type { Metadata } from 'next';
import Link from 'next/link';
import { Blocks } from '../../components/Words';
import { modules } from '../../lessons/lessons';

export const metadata: Metadata = { title: 'Modules' };

export default function ModulesPage() {
  return (
    <div className="stack">
      <header className="page-head">
        <h1>Modules</h1>
        <p className="lede">
          Each module has lessons to read and a lab to practise in. You can start with either.
        </p>
      </header>
      <ul className="labs" role="list">
        {modules().map((m) => (
          <li key={m.id}>
            <h2>
              <Link href={`/modules/${m.id}`}>{m.title}</Link>
            </h2>
            <Blocks blocks={m.about} />
            <ol className="lesson-list" role="list">
              {m.lessons.map((l) => (
                <li key={l.id}>
                  <Link href={l.href}>{l.title}</Link>
                  <span className="muted small">{l.minutes} min</span>
                </li>
              ))}
            </ol>
            <Link className="btn secondary small-btn" href={`/play/${m.lab.id}`}>
              Open the lab
              <span className="sr-only">: {m.lab.title}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
