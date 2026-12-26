import type { DocmapEntry } from '@playground/docmap/schema';
import type { ProvKind } from '../components/ProvIcon';

/** A command as the page shows it, with where it comes from. */
export interface Row {
  text: string;
  kind: ProvKind;
  /** The docs section, or the other source, in words. */
  from: string;
  href?: string;
}

const LAB_AUTHORED = 'written for this lab';

export const linkOf = (e: DocmapEntry): string | undefined =>
  e.url && (e.anchor ? `${e.url}#${e.anchor}` : e.url);

/** The page and its section, without the page's name twice. */
export function sectionOf({ page, section }: DocmapEntry): string {
  const rest = section.split(' › ').filter((part, k) => k > 0 || part !== page);
  return [page, ...rest].join(' › ');
}

export const sourceOf = ({ method, page }: DocmapEntry): string =>
  method?.source === 'lab-authored' ? LAB_AUTHORED : (method?.source ?? page);

/** A command that comes from this doc map entry. */
export function rowFrom(e: DocmapEntry, text: string): Row {
  const kind = e.method?.kind ?? e.kind;
  // The lab's own way to do an official step has no page: the link is that of the step.
  const href = kind === e.kind ? linkOf(e) : undefined;
  return { text, kind, from: kind === 'official' ? sectionOf(e) : sourceOf(e), href };
}

/** The commands of an entry differ per server only in the member's name. */
const plain = (text: string) => text.trim().replace(/mongodb\d\.example\.net/g, 'member');

/** The doc map entry that has this command, whichever member it names. */
export function entryOf(
  docmap: ReadonlyMap<string, DocmapEntry>,
  text: string,
): DocmapEntry | undefined {
  const wanted = plain(text);
  return [...docmap.values()].find((e) => {
    const own = e.method?.command ?? e.exact;
    return own && (plain(own) === wanted || own.split('\n').some((l) => plain(l) === wanted));
  });
}

/** A command a hint has, looked up in the doc map. */
export function rowOf(docmap: ReadonlyMap<string, DocmapEntry>, text: string): Row {
  const e = entryOf(docmap, text);
  return e ? rowFrom(e, text) : { text, kind: 'extra', from: LAB_AUTHORED };
}
