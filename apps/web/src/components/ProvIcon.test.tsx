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

  it('shows the visible label only when asked', () => {
    expect(renderToStaticMarkup(<ProvIcon kind="lab" />)).not.toContain('class="lbl"');
    expect(renderToStaticMarkup(<ProvIcon kind="lab" showLabel />)).toContain(
      '<span class="lbl">Lab only</span>',
    );
  });

  it('uses a different shape per kind', () => {
    const shapes = (['official', 'extra', 'lab'] as const).map(
      (k) => renderToStaticMarkup(<ProvIcon kind={k} />).match(/<path d="([^"]+)"/)?.[1],
    );
    expect(new Set(shapes).size).toBe(3);
  });
});
