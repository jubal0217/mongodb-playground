import Link from 'next/link';
import type { Inline, TextBlock } from '../content/markdown';
import { DocLink } from './DocLink';

export const Words = ({ text }: { text: readonly Inline[] }) =>
  text.map((part, k) =>
    typeof part === 'string' ? (
      part
    ) : 'code' in part ? (
      <code key={k}>{part.code}</code>
    ) : part.from ? (
      <DocLink key={k} kind={part.from} href={part.to}>
        <Words text={part.text} />
      </DocLink>
    ) : (
      <Link key={k} href={part.to}>
        <Words text={part.text} />
      </Link>
    ),
  );

export const Blocks = ({ blocks }: { blocks: readonly TextBlock[] }) =>
  blocks.map((b, k) =>
    b.kind === 'p' ? (
      <p key={k}>
        <Words text={b.text} />
      </p>
    ) : (
      <ul key={k}>
        {b.items.map((item, i) => (
          <li key={i}>
            <Words text={item} />
          </li>
        ))}
      </ul>
    ),
  );
