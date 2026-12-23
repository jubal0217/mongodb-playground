import type { Metadata } from 'next';
import { join } from 'node:path';
import { loadDocmap } from '@playground/docmap';
import { scenarios } from '@playground/scenarios';
import { Lab } from '../../../components/Lab';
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
  const { title } = await find(props);
  // Nothing links here yet, and the page has no steps to follow.
  return { title, robots: { index: false } };
}

export default async function PlayPage(props: Props) {
  const { id, title, nodes, start } = await find(props);
  // The scenarios type some of the docs' commands themselves, to set the servers up.
  const docmap = loadDocmap('9.0', join(process.cwd(), '../../content/docmap')).filter(
    (e) => e.exact || e.method,
  );
  // The cards are on the page before the simulator loads.
  const cards = cardsOf(start(new Map(docmap.map((e) => [e.id, e]))));
  return (
    <Lab
      key={id}
      scenario={id}
      title={title}
      servers={nodes.map(({ name, ip }) => ({ name, ip }))}
      docmap={docmap}
      cards={cards}
    />
  );
}
