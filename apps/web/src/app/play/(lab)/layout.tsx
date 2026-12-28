import type { ReactNode } from 'react';
import { scenarios } from '@playground/scenarios';
import { LabPicker } from '../../../components/LabPicker';
import { Preload } from '../../../components/Preload';

/** What stays on the page from one lab to the next. */
export default function PlayLayout({ children }: { children: ReactNode }) {
  const labs = scenarios.map(({ id, title, nodes }) => ({ id, title, servers: nodes.length }));
  return (
    <div className="play">
      <Preload fonts={['mono']} />
      <a className="skip" href="#terminal">
        Skip to the terminal
      </a>
      <a className="skip" href="#lab-panel">
        Skip to the steps
      </a>
      <LabPicker labs={labs} />
      {children}
    </div>
  );
}
