import type { Block, Inline } from '../lab/text';

export const Words = ({ text }: { text: readonly Inline[] }) =>
  text.map((part, k) => (typeof part === 'string' ? part : <code key={k}>{part.code}</code>));

export const Blocks = ({ blocks }: { blocks: readonly Block[] }) =>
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
