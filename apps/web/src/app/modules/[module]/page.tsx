import type { Metadata } from 'next';
import Link from 'next/link';
import { Fragment } from 'react';
import type { Scenario } from '@playground/scenarios';
import { Crumbs } from '../../../components/Crumbs';
import { DocLink } from '../../../components/DocLink';
import { LabLink } from '../../../components/LabLink';
import { Blocks, Words } from '../../../components/Words';
import { docmap } from '../../../content/docmap';
import { linkOf, sectionOf } from '../../../lab/rows';
import { loadLabText, sizeOf } from '../../../lab/text';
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

/** The sections of the docs a lab follows. Several entries can come from one of them. */
const sectionsOf = (lab: Scenario) => [
  ...new Map(
    lab.steps
      .flatMap((s) => s.docs.map((id) => docmap().get(id)!))
      .filter((e) => e.kind === 'official')
      .map((e) => [linkOf(e)!, sectionOf(e)]),
  ),
];

export default async function ModulePage(props: Props) {
  const { title, about, lessons, labs } = await find(props);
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
        <h2 id="h-lab">{labs.length > 1 ? 'Labs' : 'Lab'}</h2>
        <ol className="lesson-list" role="list">
          {labs.map((lab) => (
            <li key={lab.id}>
              <LabLink lab={lab.id}>{lab.title}</LabLink>
              <span className="muted small">{sizeOf(lab)}</span>
              <Blocks blocks={loadLabText(lab).goal} />
            </li>
          ))}
        </ol>
      </section>
      <section className="wide" aria-labelledby="h-docs">
        <h2 id="h-docs">Docs sections, in the order of the steps</h2>
        {labs.map((lab) => (
          <Fragment key={lab.id}>
            {labs.length > 1 && <h3>{lab.title}</h3>}
            <ol className="docs-list">
              {sectionsOf(lab).map(([href, section]) => (
                <li key={href}>
                  <DocLink kind="official" href={href}>
                    {section}
                  </DocLink>
                </li>
              ))}
            </ol>
          </Fragment>
        ))}
      </section>
    </div>
  );
}
