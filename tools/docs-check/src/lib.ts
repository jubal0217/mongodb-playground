export interface CheckEntry {
  id: string;
  url: string;
  anchor: string;
  file?: string;
}

export interface UrlGroup {
  url: string;
  entries: CheckEntry[];
}

export type Outcome =
  | { status: 'ok' }
  | { status: 'missing-anchor' }
  | { status: 'http'; code: number }
  | { status: 'error'; message: string };

export interface CheckResult {
  entry: CheckEntry;
  outcome: Outcome;
}

/** Group entries that point at the same URL, keeping first-seen order. */
export function groupByUrl(entries: readonly CheckEntry[]): UrlGroup[] {
  const groups = new Map<string, UrlGroup>();
  for (const entry of entries) {
    let group = groups.get(entry.url);
    if (!group) {
      group = { url: entry.url, entries: [] };
      groups.set(entry.url, group);
    }
    group.entries.push(entry);
  }
  return [...groups.values()];
}

export function formatLine(result: CheckResult): string {
  const { entry, outcome } = result;
  const target = `${entry.url}#${entry.anchor}`;
  switch (outcome.status) {
    case 'ok':
      return `OK              ${entry.id}  ${target}`;
    case 'missing-anchor':
      return `MISSING ANCHOR  ${entry.id}  ${target}`;
    case 'http':
      return `HTTP ${outcome.code}        ${entry.id}  ${target}`;
    case 'error':
      return `ERROR           ${entry.id}  ${target}  (${outcome.message})`;
  }
}

export function summarize(results: readonly CheckResult[]): {
  total: number;
  failed: number;
  exitCode: 0 | 1;
} {
  const failed = results.filter((r) => r.outcome.status !== 'ok').length;
  return { total: results.length, failed, exitCode: failed > 0 ? 1 : 0 };
}

export function formatReport(results: readonly CheckResult[]): string {
  const { total, failed } = summarize(results);
  const lines = results.map(formatLine);
  lines.push(
    '',
    failed === 0 ? `All ${total} anchors found.` : `${failed} of ${total} entries failed.`,
  );
  return lines.join('\n');
}
