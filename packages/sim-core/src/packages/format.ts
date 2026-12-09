/**
 * dnf 4.14's output formats (dnf/cli/format.py, output.py, progress.py). The lab assumes an
 * 80-column terminal, as for sudo's usage text.
 */
export const COLS = 80;

/** format.py format_number: divide by 1024 while over 999, one decimal below 9.95. */
export function formatNumber(n: number, float = false): string {
  const symbols = [' ', 'k', 'M', 'G', 'T', 'P', 'E', 'Z', 'Y'];
  let depth = 0;
  let v = n;
  while (v > 999 && depth < symbols.length - 1) {
    v /= 1024;
    depth++;
  }
  // An int that was never divided prints as is; anything else with one decimal below 9.95.
  const num =
    depth === 0 && !float ? String(Math.trunc(v)) : v < 9.95 ? v.toFixed(1) : v.toFixed(0);
  return `${num} ${symbols[depth]}`;
}

/** Python's '%-*.*s': pad or cut to exactly `width`. */
const fit = (s: string, width: number) => s.slice(0, width).padEnd(width);

/**
 * A finished download, as progress.py prints it: the text cut to fit, then speed, size and
 * time (` %5sB/s | %5sB %9s    `).
 */
export function progressLine(
  text: string,
  bytes: number,
  seconds: number,
  speed = bytes / Math.max(seconds, 1),
): string {
  const tail = ` ${formatNumber(speed).padStart(5)}B/s | ${formatNumber(bytes).padStart(5)}B ${clock(seconds).padStart(9)}    `;
  // The tail is 33 columns, so the text gets the other 47.
  return fit(text, COLS - 33) + tail;
}

/** output.py's Total line: like a download line, with one more trailing space. */
export const totalLine = (bytes: number, seconds: number): string =>
  progressLine('Total', bytes, seconds) + ' ';

const clock = (seconds: number) =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.floor(seconds) % 60).padStart(2, '0')}`;

/** The transaction's progress rows: action padded to 17, name to 52, then `n/N` and a space. */
export function stepLine(action: string, name: string, n: number, total: number): string {
  const count = `${n}/${total}`;
  return `  ${action.padEnd(17)}: ${name.padEnd(52)}   ${count.padStart(2 * String(total).length + 1)} `;
}

/**
 * output.py calcColumns, ported line for line: widths for columns of text, given for each column
 * how many items have each length. Spare space goes where it lets the most items fit.
 */
export function calcColumns(
  lengths: number[][],
  start: number[] | null = null,
  remainder = 0,
  totalWidth = COLS,
  indent = '',
): number[] {
  let cols = lengths.length;
  const data = lengths.map((ls) => {
    const counts = new Map<number, number>();
    for (const l of ls) counts.set(l, (counts.get(l) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => a[0] - b[0]);
  });
  const columns = start ? [...start] : [...Array<number>(cols - 1).fill(1), 0];
  let left = totalWidth - (columns.reduce((a, b) => a + b, 0) + (cols - 1) + indent.length);
  if (!columns[cols - 1]) left += 1;
  const helpsFor = (current: number, tups: [number, number][], room: number) => {
    let ret = 0;
    for (const [len, count] of tups) {
      if (room < len - current) break;
      ret += count;
    }
    return ret;
  };
  while (left > 0) {
    let helps = 0;
    let val = 0;
    for (let d = 0; d < cols; d++) {
      const thelps = helpsFor(columns[d]!, data[d]!, left);
      if (!thelps) continue;
      if (helps && d === cols - 1 && thelps / 2 < helps) continue;
      if (thelps < helps) continue;
      helps = thelps;
      val = d;
    }
    if (helps) {
      const diff = data[val]!.shift()![0] - columns[val]!;
      if (!columns[val] && val === cols - 1) left -= 1;
      columns[val]! += diff;
      left -= diff;
      continue;
    }
    const overflowed = data.filter((d) => d.length).length;
    if (overflowed) {
      const norm = Math.floor(left / overflowed);
      for (let d = 0; d < cols; d++) {
        if (!data[d]!.length) continue;
        columns[d]! += norm;
        left -= norm;
      }
    }
    cols -= 1;
    const norm = Math.floor(left / cols);
    for (let d = 0; d < cols; d++) columns[d]! += norm;
    columns[remainder]! += left - cols * norm;
    left = 0;
  }
  return columns;
}

/**
 * dnf's textwrap_fill for `Key : value` lines: each line of the value wrapped at the terminal
 * width on spaces, the first after `first`, the rest after `rest`; an empty line is `rest` alone.
 */
export function fill(text: string, first: string, rest: string, width = COLS): string {
  const out: string[] = [];
  let indent = first;
  for (const para of text.split('\n')) {
    let line = indent;
    let empty = true;
    for (const word of para.split(' ').filter(Boolean)) {
      if (!empty && line.length + 1 + word.length > width) {
        out.push(line);
        line = rest;
        empty = true;
      }
      line += (empty ? '' : ' ') + word;
      empty = false;
    }
    out.push(line);
    indent = rest;
  }
  return out.join('\n') + '\n';
}
