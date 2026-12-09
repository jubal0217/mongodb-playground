/**
 * Writing to a kernel setting under /sys or /proc/sys: the kernel takes one of its words or a
 * number in range, and refuses anything else with EINVAL. sysfs shows a choice in brackets.
 */
const CHOICES: Record<string, string[]> = {
  '/sys/kernel/mm/transparent_hugepage/enabled': ['always', 'madvise', 'never'],
  '/sys/kernel/mm/transparent_hugepage/defrag': [
    'always',
    'defer',
    'defer+madvise',
    'madvise',
    'never',
  ],
};
const RANGES: Record<string, [number, number]> = {
  '/sys/kernel/mm/transparent_hugepage/khugepaged/max_ptes_none': [0, 511],
  '/proc/sys/vm/overcommit_memory': [0, 2],
};

/** The file's new text after writing `content`, 'Invalid argument', or null if not a setting. */
export function writeSetting(path: string, content: string): string | 'Invalid argument' | null {
  const value = content.trim();
  const choices = CHOICES[path];
  if (choices) {
    if (!choices.includes(value)) return 'Invalid argument';
    return choices.map((c) => (c === value ? `[${c}]` : c)).join(' ') + '\n';
  }
  const range = RANGES[path];
  if (range) {
    if (!/^\d+$/.test(value) || +value < range[0] || +value > range[1]) return 'Invalid argument';
    return `${+value}\n`;
  }
  return null;
}
