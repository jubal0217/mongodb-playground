import type { DocmapEntry } from '@playground/docmap/schema';
import { loadDocmap } from '@playground/docmap';
import { contentPath } from './files';

let entries: ReadonlyMap<string, DocmapEntry> | undefined;

/** The doc map by id, read once a build. */
export const docmap = (): ReadonlyMap<string, DocmapEntry> =>
  (entries ??= new Map(loadDocmap('9.0', contentPath('docmap')).map((e) => [e.id, e])));
