import type { Metadata } from 'next';
import Link from 'next/link';
import { Crumbs } from '../../../components/Crumbs';
import { DocLink } from '../../../components/DocLink';
import { Blocks, Words } from '../../../components/Words';
import { docmap } from '../../../content/docmap';
import { linkOf, sectionOf } from '../../../lab/rows';
import { loadLabText } from '../../../lab/text';
import { modules } from '../../../lessons/lessons';

interface Props {
  params: Promise<{ module: string }>;
}

export const dynamicParams = false;
export const generateStaticParams = () => modules().map((m) => ({ module: m.id }));

const find = async ({ params }: Props) => {
  const { module } = await params;
  return modules().find((m) => m.id === module)!;
};

export async function generateMetadata(props: Props): Promise<Metadata> {
  return { title: (await find(props)).title };
}

export default async function ModulePage(props: Props) {
  const { title, about, lessons, lab } = await find(props);
  const entries = lab.steps.flatMap((s) => s.docs.map((id) => docmap().get(id)!));
  // Several entries can come from one section.
  const sections = new Map(
    entries.filter((e) => e.kind === 'official').map((e) => [linkOf(e), sectionOf(e)]),
  );
  const { goal } = loadLabText(
    lab.id,
    lab.title,
    lab.steps.map((s) => s.id),
  );
  const needed = lab.steps.filter((s) => !s.read && !s.optional).length;
  return (
    <div className="page page-2">
      <header className="page-head wide">
        <Crumbs above={[{ href: '/modules', title: 'Modules' }]} here={title} />
        <h1>{title}</h1>
        <Blocks blocks={about} />
      </header>
      <section aria-labelledby="h-lessons">
        <h2 id="h-lessons">Lessons</h2>
        <ol className="lesson-list" role="list">
          {lessons.map((l) => (
            <li key={l.id}>
              <Link href={l.href}>{l.title}</Link>
              <span className="muted small">{l.minutes} min</span>
              <p>
                <Words text={l.summary} />
              </p>
            </li>
          ))}
        </ol>
      </section>
      <section aria-labelledby="h-lab">
        <h2 id="h-lab">Lab</h2>
        <h3>{lab.title}</h3>
        <Blocks blocks={goal} />
        <p className="muted small">
          {lab.nodes.length === 1 ? '1 server' : `${lab.nodes.length} servers`}, {needed} steps
        </p>
        <div>
          <Link className="btn" href={`/play/${lab.id}`}>
            Open the lab
          </Link>
        </div>
      </section>
      <section className="wide" aria-labelledby="h-docs">
        <h2 id="h-docs">Docs sections, in the lab&apos;s order</h2>
        <ol className="docs-list">
          {[...sections].map(([href, section]) => (
            <li key={href}>
              <DocLink kind="official" href={href}>
                {section}
              </DocLink>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
