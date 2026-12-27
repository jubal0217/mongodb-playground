import { preload } from 'react-dom';

const LATIN = {
  body: new URL(
    '@fontsource/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-400-normal.woff2',
    import.meta.url,
  ),
  display600: new URL(
    '@fontsource/barlow-semi-condensed/files/barlow-semi-condensed-latin-600-normal.woff2',
    import.meta.url,
  ),
  display700: new URL(
    '@fontsource/barlow-semi-condensed/files/barlow-semi-condensed-latin-700-normal.woff2',
    import.meta.url,
  ),
  mono: new URL(
    '@fontsource/atkinson-hyperlegible-mono/files/atkinson-hyperlegible-mono-latin-400-normal.woff2',
    import.meta.url,
  ),
};

/**
 * Asks for the fonts a page starts with, together with its styles. Otherwise the browser finds
 * them once it has laid the page out, and the text moves when they arrive.
 */
export function Preload({ fonts }: { fonts: (keyof typeof LATIN)[] }) {
  for (const font of fonts) {
    preload(String(LATIN[font]), { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' });
  }
  return null;
}
