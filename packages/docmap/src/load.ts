import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { docmapEntrySchema, type DocmapEntry } from './schema';

export type LoadedEntry = DocmapEntry & { file: string };

export class DocmapError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(
      `Doc map is invalid (${problems.length} problem${problems.length === 1 ? '' : 's'}):\n` +
        problems.map((p) => `  - ${p}`).join('\n'),
    );
    this.name = 'DocmapError';
    this.problems = problems;
  }
}

const here = dirname(fileURLToPath(import.meta.url));
const defaultRoot = join(here, '..', '..', '..', 'content', 'docmap');

/** Validate raw entries (already parsed from YAML). Returns entries and problems. */
export function validateEntries(
  raw: unknown,
  file: string,
): { entries: LoadedEntry[]; problems: string[] } {
  const entries: LoadedEntry[] = [];
  const problems: string[] = [];
  if (!Array.isArray(raw)) {
    return { entries, problems: [`${file}: top level must be a list of entries`] };
  }
  raw.forEach((item, i) => {
    const label = `${file} entry ${i + 1}${typeof item?.id === 'string' ? ` (${item.id})` : ''}`;
    const result = docmapEntrySchema.safeParse(item);
    if (result.success) {
      entries.push({ ...result.data, file });
    } else {
      for (const issue of result.error.issues) {
        const path = issue.path.length ? issue.path.join('.') : '(entry)';
        problems.push(`${label}: ${path}: ${issue.message}`);
      }
    }
  });
  return { entries, problems };
}

/** Load and validate content/docmap/<version>/*.yaml. Throws one error listing every problem. */
export function loadDocmap(version = '9.0', root: string = defaultRoot): LoadedEntry[] {
  const dir = join(root, version);
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.yaml'))
    .sort();
  const all: LoadedEntry[] = [];
  const problems: string[] = [];

  for (const file of files) {
    let raw: unknown;
    try {
      raw = parse(readFileSync(join(dir, file), 'utf8'));
    } catch (err) {
      problems.push(`${file}: cannot parse YAML: ${(err as Error).message}`);
      continue;
    }
    const result = validateEntries(raw, file);
    all.push(...result.entries);
    problems.push(...result.problems);
  }

  const seen = new Map<string, string>();
  for (const entry of all) {
    const first = seen.get(entry.id);
    if (first) problems.push(`${entry.file}: duplicate id "${entry.id}" (first used in ${first})`);
    else seen.set(entry.id, entry.file);
  }

  if (problems.length > 0) throw new DocmapError(problems);
  return all;
}
