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
        <p className="lede">
          Each lab is a list of steps to do in a simulated terminal. You can stop at any time and
          continue later.
        </p>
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
      <p className="labs-kept muted small">
        Labs are saved in this browser only, and a lab says so when it can&apos;t be saved. Safari
        deletes them when you haven&apos;t used the site for seven days.
      </p>
    </div>
  );
}
