import type { Exhibit } from '../lessons/lessons';
import type { Terminal } from '../lessons/play';
import { linkOf, sectionOf } from '../lab/rows';
import { siteConfig } from '../site.config';
import { FIGURES } from './figures';
import { ProvIcon } from './ProvIcon';
import { Words } from './Words';

/** What a lesson shows beside its text. */
export function ExhibitView({ exhibit: x, servers }: { exhibit: Exhibit; servers: number }) {
  if (x.kind === 'terminal') return <TerminalBlock terminal={x.terminal} servers={servers} />;
  if (x.kind === 'docs') {
    return (
      <figure className="exhibit">
        <figcaption>
          <ProvIcon kind="official" section={sectionOf(x.entry)} href={linkOf(x.entry)} showLabel />
          <code>{x.of}</code>
        </figcaption>
        <pre className="docs-block">{x.entry.exact!.trimEnd()}</pre>
        <p className="muted small">
          Copied from the docs, © 2026 MongoDB, Inc.,{' '}
          <a href={siteConfig.licenseUrl} target="_blank" rel="noopener">
            CC BY-NC-SA 3.0 US
          </a>
        </p>
      </figure>
    );
  }
  if (x.kind === 'table') {
    return (
      <table className="exhibit">
        <thead>
          <tr>
            {x.head.map((cell, k) => (
              <th key={k} scope="col">
                <Words text={cell} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {x.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, k) => (
                <td key={k}>
                  <Words text={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  if (x.kind === 'note') {
    const lab = x.label === 'Lab only';
    return (
      <div className={`exhibit callout${lab ? ' callout-lab' : ''}`}>
        <p className="callout-label">
          {lab && <ProvIcon kind="lab" />}
          {x.label}
        </p>
        <p>
          <Words text={x.text} />
        </p>
      </div>
    );
  }
  const Figure = FIGURES[x.name]!;
  return (
    <figure className="exhibit drawing">
      <Figure />
      <figcaption>{x.text}</figcaption>
    </figure>
  );
}

function TerminalBlock({ terminal, servers }: { terminal: Terminal; servers: number }) {
  const { title, server, shown, rows } = terminal;
  return (
    <figure className="exhibit">
      <figcaption>
        <b>{title}</b>
        {servers > 1 && server && <span className="muted small">typed on {server}</span>}
        <span className="exhibit-from">
          {rows.map((r) => (
            <ProvIcon key={r.from} kind={r.kind} section={r.from} href={r.href} />
          ))}
        </span>
      </figcaption>
      <pre className="shot">
        {shown.map((l, k) =>
          l.kind === 'server' ? (
            <span key={k} className="shot-server">
              {l.name}
              {'\n'}
            </span>
          ) : l.kind === 'cut' ? (
            <span key={k} className="shot-cut">
              <span className="sr-only">(some lines left out)</span>
            </span>
          ) : (
            <span key={k} className="shot-line">
              {l.kind === 'typed' ? (
                <>
                  {l.prompt}
                  <b>{l.text}</b>
                </>
              ) : (
                l.text
              )}
              {'\n'}
            </span>
          ),
        )}
      </pre>
    </figure>
  );
}
