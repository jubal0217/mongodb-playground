import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The repository's content folder, from wherever in the repository the build or a test runs. */
export function contentPath(...parts: string[]): string {
  let dir = process.cwd();
  while (!existsSync(join(dir, 'content/en'))) {
    if (dir === dirname(dir)) throw new Error('No content folder above the working directory');
    dir = dirname(dir);
  }
  return join(dir, 'content', ...parts);
}

/** A file of the content folder. Git can check it out with Windows line endings. */
export const readContent = (...parts: string[]): string =>
  readFileSync(contentPath(...parts), 'utf8').replaceAll('\r\n', '\n');
