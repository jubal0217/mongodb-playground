import type { ReactNode } from 'react';
import type { ProvKind } from './ProvIcon';
import { ProvIcon } from './ProvIcon';

/** A link to a source outside this site, with the icon that says which kind it is. */
export const DocLink = ({
  kind,
  href,
  children,
}: {
  kind: ProvKind;
  href?: string;
  children: ReactNode;
}) => (
  <a className="doc-link" href={href} target="_blank" rel="noopener">
    {/* Without this a line can end between the icon and the words. */}
    <span className="nowrap">
      <ProvIcon kind={kind} />
      {'\u00a0'}
    </span>
    {children}
    <span className="sr-only"> (opens in a new tab)</span>
  </a>
);
