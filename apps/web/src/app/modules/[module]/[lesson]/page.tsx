import type { Metadata } from 'next';
import Link from 'next/link';
import { Crumbs } from '../../../../components/Crumbs';
import { DocLink } from '../../../../components/DocLink';
import { ExhibitView } from '../../../../components/Exhibits';
import { LabLink } from '../../../../components/LabLink';
import { Preload } from '../../../../components/Preload';
import { NewHere } from '../../../../components/tour';
import { Blocks } from '../../../../components/Words';
import { linkOf, sectionOf } from '../../../../lab/rows';
import { modules } from '../../../../lessons/lessons';

interface Props {
  params: Promise<{ module: string; lesson: string }>;
}

export const dynamicParams = false;
export const generateStaticParams = () =>
  modules().flatMap((m) => m.lessons.map((l) => ({ module: m.id, lesson: l.id })));

const find = async ({ params }: Props) => {
  const { module: id, lesson } = await params;
  const of = modules().find((m) => m.id === id)!;
  return { of, lesson: of.lessons.find((l) => l.id === lesson)! };
};

export async function generateMetadata(props: Props): Promise<Metadata> {
  return { title: (await find(props)).lesson.title };
}

const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' });

export default async function LessonPage(props: Props) {
  const { of, lesson } = await find(props);
  const { title, intro, sections, sources, checked, minutes } = lesson;
  const pages = new Map(lesson.follows.map((e) => [e.url!, e.page]));
  // Several entries can come from one section.
  const from = new Map(
    sources.map((e) => [linkOf(e), { ...e, name: e.kind === 'official' ? sectionOf(e) : e.page }]),
  );
  const next = of.lessons[of.lessons.indexOf(lesson) + 1];
  return (
    <article className="lesson">
      <Preload fonts={['mono']} />
      <header className="lesson-top">
        <div className="page-head">
          <Crumbs
            above={[
              { href: '/modules', title: 'Modules' },
              { href: `/modules/${of.id}`, title: of.title },
            ]}
            here={title}
          />
          <h1>{title}</h1>
          <Blocks blocks={intro} />
          <NewHere />
        </div>
        <div className="lesson-facts">
          <nav aria-labelledby="h-toc">
            <h2 id="h-toc">In this lesson</h2>
            <ul className="toc" role="list">
              {sections.map((s) => (
                <li key={s.id}>
                  <a href={`#${s.id}`}>{s.title}</a>
                </li>
              ))}
            </ul>
          </nav>
          <div>
            <h2>Follows the docs</h2>
            <ul className="toc" role="list">
              {[...pages].map(([url, page]) => (
                <li key={url}>
                  <DocLink kind="official" href={url}>
                    {page}
                  </DocLink>
                </li>
              ))}
            </ul>
            <p className="muted small">
              About {minutes} {minutes === 1 ? 'minute' : 'minutes'} to read. Checked against the
              docs on <span className="nowrap">{day.format(new Date(checked))}</span>.
            </p>
          </div>
        </div>
      </header>

      {sections.map((s) => (
        <section key={s.id} className="lesson-part" aria-labelledby={s.id}>
          <div className="lesson-text">
            <h2 id={s.id}>{s.title}</h2>
            <Blocks blocks={s.text} />
          </div>
          <div className="lesson-side">
            {s.exhibits.map((x, k) => (
              <ExhibitView key={k} exhibit={x} servers={lesson.lab.nodes.length} />
            ))}
          </div>
        </section>
      ))}

      <footer className="lesson-end">
        <div className="lesson-do">
          <LabLink className="btn" lab={lesson.lab.id}>
            Practise it in the lab
          </LabLink>
          {next && (
            <Link className="btn secondary" href={next.href}>
              Next lesson: {next.title}
            </Link>
          )}
        </div>
        <section aria-labelledby="h-sources">
          <h2 id="h-sources">Sources</h2>
          <ul className="docs-list" role="list">
            {[...from].map(([href, { id, kind, name }]) => (
              <li key={id}>
                <DocLink kind={kind} href={href}>
                  {name}
                </DocLink>
              </li>
            ))}
          </ul>
          <p className="muted small">
            The explanations are ours. The terminal output is the simulator&apos;s, written when
            this site was built. It follows the real tools, and some numbers in it, such as times
            and process IDs, are made up.
          </p>
        </section>
      </footer>
    </article>
  );
}
