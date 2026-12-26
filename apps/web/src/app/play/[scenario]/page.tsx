import type { Metadata } from 'next';
import { scenarios } from '@playground/scenarios';
import { AboutLab } from '../../../components/AboutLab';
import { Lab } from '../../../components/Lab';
import { Blocks, Words } from '../../../components/Words';
import { script, stepInfos } from '../../../lab/steps';
import { docmap as loadDocs } from '../../../content/docmap';
import { loadLabText } from '../../../lab/text';
import { lessonsFor } from '../../../lessons/lessons';
import { Guide } from '../../../terminal/guide';
import { cardsOf } from '../../../terminal/status';

interface Props {
  params: Promise<{ scenario: string }>;
}

export const dynamicParams = false;
export const generateStaticParams = () => scenarios.map((s) => ({ scenario: s.id }));

const find = async ({ params }: Props) => {
  const { scenario } = await params;
  return scenarios.find((s) => s.id === scenario)!;
};

export async function generateMetadata(props: Props): Promise<Metadata> {
  return { title: (await find(props)).title };
}

export default async function PlayPage(props: Props) {
  const scenario = await find(props);
  const { id, title, nodes, steps } = scenario;
  const docmap = loadDocs();
  // The scenarios type some of the docs' commands themselves, to set the servers up.
  const entries = [...docmap.values()];
  const text = loadLabText(
    id,
    title,
    steps.map((s) => s.id),
  );
  const lessons = lessonsFor(id).map(({ href, title }) => ({ href, title }));
  const servers = nodes.map(({ name, ip }) => ({ name, ip }));
  // The cards and the steps are on the page before the simulator loads.
  const pg = scenario.start(docmap);
  const nextLab = scenarios[scenarios.indexOf(scenario) + 1];
  return (
    <Lab
      key={id}
      scenario={id}
      title={title}
      servers={servers}
      docmap={entries.filter((e) => e.exact || e.method)}
      steps={stepInfos(scenario, docmap, text)}
      about={<AboutLab text={text} servers={servers} lessons={lessons} />}
      summary={{
        built: <Words text={text.built} />,
        tryNext: text.next.length > 0 && <Blocks blocks={text.next} />,
        script: script(scenario, docmap),
        lessons,
        nextLab: nextLab ? { href: `/play/${nextLab.id}`, title: nextLab.title } : null,
      }}
      start={{
        at: pg.at,
        waiting: false,
        notes: [],
        fresh: null,
        cards: cardsOf(pg),
        guide: new Guide(scenario, entries, pg).view(),
      }}
    />
  );
}
