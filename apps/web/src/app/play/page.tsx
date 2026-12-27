import type { Metadata } from 'next';
import { scenarios } from '@playground/scenarios';
import { LabItem } from '../../components/LabProgress';
import { Blocks } from '../../components/Words';
import { loadLabText, sizeOf, stepsOf } from '../../lab/text';

export const metadata: Metadata = { title: 'Your labs' };

export default function LabsPage() {
  return (
    <div className="stack">
      <header className="page-head">
        <h1>Your labs</h1>
      </header>
      <ul className="labs" role="list">
        {scenarios.map((lab) => (
          <LabItem
            key={lab.id}
            id={lab.id}
            title={lab.title}
            goal={<Blocks blocks={loadLabText(lab).goal} />}
            size={sizeOf(lab)}
            steps={stepsOf(lab)}
          />
        ))}
      </ul>
      <p className="muted small">
        Your labs are saved in this browser only. Safari deletes them when you haven&apos;t used the
        site for seven days.
      </p>
    </div>
  );
}
