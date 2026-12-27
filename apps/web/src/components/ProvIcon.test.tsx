import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProvIcon } from './ProvIcon';

const names = { official: 'MongoDB docs', extra: 'Not in docs', lab: 'Lab only' } as const;

describe('ProvIcon', () => {
  for (const kind of ['official', 'extra', 'lab'] as const) {
    it(`${kind} without href is an image with a label`, () => {
      const html = renderToStaticMarkup(<ProvIcon kind={kind} />);
      expect(html).toContain('role="img"');
      expect(html).toContain(`aria-label="${names[kind]}"`);
      expect(html).toContain(`prov-${kind}`);
      expect(html).not.toContain('<a ');
    });

    it(`${kind} with href opens in a new tab and names the section`, () => {
      const html = renderToStaticMarkup(
        <ProvIcon kind={kind} section="Install" href="https://example.com/doc" />,
      );
      expect(html).toContain('href="https://example.com/doc"');
      expect(html).toContain('target="_blank"');
      expect(html).toContain('rel="noopener"');
      expect(html).toContain(`aria-label="${names[kind]}: Install (opens in a new tab)"`);
    });
  }

  it('is a button when it has a source without a page, so that its tip can be reached', () => {
    const html = renderToStaticMarkup(<ProvIcon kind="extra" section="man 1 dnf" />);
    expect(html).toMatch(/^<button /);
    expect(html).toContain('aria-label="Not in docs: man 1 dnf"');
    expect(html).toContain('data-tip="Not in docs"');
    expect(html).toContain('data-source="man 1 dnf"');
  });

  it('has no tip where its name is next to it', () => {
    const html = renderToStaticMarkup(<ProvIcon kind="lab" showLabel />);
    expect(html).toContain('with-label');
    expect(html).not.toContain('data-tip');
  });

  it('uses a different shape per kind', () => {
    const shapes = (['official', 'extra', 'lab'] as const).map(
      (k) => renderToStaticMarkup(<ProvIcon kind={k} />).match(/<path d="([^"]+)"/)?.[1],
    );
    expect(new Set(shapes).size).toBe(3);
  });
});
