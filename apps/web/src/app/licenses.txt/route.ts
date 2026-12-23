import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const dynamic = 'force-static';

/** The packages whose code or fonts the built site serves. Minifying drops their notices. */
const PACKAGES = [
  '@xterm/xterm',
  '@xterm/addon-fit',
  'next',
  'react',
  'react-dom',
  '@fontsource/atkinson-hyperlegible-mono',
  '@fontsource/atkinson-hyperlegible-next',
  '@fontsource/barlow-semi-condensed',
];

/** Written to /licenses.txt when the site is built, from the packages themselves. */
export function GET() {
  const read = (name: string, file: string) =>
    readFileSync(join(process.cwd(), 'node_modules', name, file), 'utf8');
  const parts = PACKAGES.map((name) => {
    const { version } = JSON.parse(read(name, 'package.json')) as { version: string };
    const file = name === 'next' ? 'license.md' : 'LICENSE';
    return `${name} ${version}\n\n${read(name, file).trim()}\n`;
  });
  return new Response(parts.join(`\n${'-'.repeat(72)}\n\n`), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
