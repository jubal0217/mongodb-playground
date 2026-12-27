import type { ProvKind } from './ProvIcon';
import { ProvIcon } from './ProvIcon';

const MEANINGS: { kind: ProvKind; brief: string; full: string }[] = [
  {
    kind: 'official',
    brief: 'From the MongoDB docs. The icon links to the section.',
    full: "It is in the MongoDB docs, and the icon links to the section. If the lab changed something, the step's Why says what.",
  },
  {
    kind: 'extra',
    brief: 'From another source, or written for this lab.',
    full: "It comes from another source, such as a man page or firewalld's documentation, or it is written for this lab. Point at the icon to see which.",
  },
  {
    kind: 'lab',
    brief: "Different from the docs' advice on purpose. Don't copy it to a real server.",
    full: "The lab goes against the docs' advice here, on purpose. The text beside it says what the docs recommend, so you know what to do on a real server.",
  },
];

/** What the three provenance icons mean. */
export const IconKey = ({ brief = false }: { brief?: boolean }) => (
  <ul className={brief ? 'icon-key brief' : 'icon-key'} role="list">
    {MEANINGS.map((m) => (
      <li key={m.kind}>
        <ProvIcon kind={m.kind} showLabel />
        <span>{brief ? m.brief : m.full}</span>
      </li>
    ))}
  </ul>
);
