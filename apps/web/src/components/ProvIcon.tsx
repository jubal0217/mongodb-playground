import type { ReactElement } from 'react';

export type ProvKind = 'official' | 'extra' | 'lab';

export const provNames: Record<ProvKind, string> = {
  official: 'MongoDB docs',
  extra: 'Not in docs',
  lab: 'Lab only',
};

export interface ProvIconProps {
  kind: ProvKind;
  section?: string;
  href?: string;
  showLabel?: boolean;
}

const common = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinejoin: 'round',
} as const;

function Glyph({ kind }: { kind: ProvKind }): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {kind === 'official' ? (
        <>
          <path d="M3 1.5h6.6L13 4.9v9.6H3z" {...common} />
          <path d="M9.4 1.7v3.5H13M5.4 8.2h5.2M5.4 11h5.2" {...common} strokeLinecap="round" />
        </>
      ) : kind === 'extra' ? (
        <path
          d="M10.6 1.7a3.7 3.7 0 0 0-3.4 5L1.9 12l2.1 2.1 5.3-5.3a3.7 3.7 0 0 0 5-3.4l-2.1 2.1-2.2-.5-.5-2.2z"
          {...common}
        />
      ) : (
        <>
          <path d="M8 1.6l6.6 12.3H1.4z" {...common} />
          <path
            d="M8 6.2v3.7M8 11.7v.1"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
}

export function ProvIcon({ kind, section, href, showLabel = false }: ProvIconProps) {
  const name = provNames[kind];
  const className = `prov prov-${kind}${showLabel ? ' with-label' : ''}`;
  const content = (
    <>
      <Glyph kind={kind} />
      {showLabel ? <span className="lbl">{name}</span> : null}
    </>
  );
  const described = section ? `${name}: ${section}` : name;
  if (href) {
    return (
      <a
        className={className}
        href={href}
        target="_blank"
        rel="noopener"
        aria-label={`${described} (opens in a new tab)`}
      >
        {content}
      </a>
    );
  }
  return (
    <span className={className} role="img" aria-label={described}>
      {content}
    </span>
  );
}
