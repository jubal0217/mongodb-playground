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
  '/sys/block/vda/queue/scheduler': ['mq-deadline', 'kyber', 'bfq', 'none'],
};
const RANGES: Record<string, [number, number]> = {
  '/sys/block/vda/queue/read_ahead_kb': [0, 2 ** 31 - 1],
  '/sys/kernel/mm/transparent_hugepage/khugepaged/max_ptes_none': [0, 511],
  '/proc/sys/vm/overcommit_memory': [0, 2],
  '/proc/sys/vm/swappiness': [0, 200],
  '/proc/sys/vm/dirty_ratio': [0, 100],
  '/proc/sys/vm/dirty_background_ratio': [0, 100],
  '/proc/sys/vm/zone_reclaim_mode': [0, 15],
  '/proc/sys/kernel/numa_balancing': [0, 1],
  '/proc/sys/net/ipv4/tcp_keepalive_time': [1, 32767],
  '/proc/sys/net/ipv4/tcp_keepalive_intvl': [1, 32767],
  '/proc/sys/net/ipv4/tcp_keepalive_probes': [1, 127],
};

/** The file's new text after writing `content`, 'Invalid argument', or null if not a setting. */
export function writeSetting(path: string, content: string): string | 'Invalid argument' | null {
  const value = content.trim();
  const choices = CHOICES[path];
  if (choices) {
    if (!choices.includes(value)) return 'Invalid argument';
    // The disk lists its schedulers with none last, unless that is the one it uses.
    if (value === 'none') return `[none] ${choices.slice(0, -1).join(' ')}\n`;
    return choices.map((c) => (c === value ? `[${c}]` : c)).join(' ') + '\n';
  }
  const range = RANGES[path];
  if (range) {
    if (!/^\d+$/.test(value) || +value < range[0] || +value > range[1]) return 'Invalid argument';
    return `${+value}\n`;
  }
  // The other files under /proc/sys the lab has hold integers; the kernel refuses anything else.
  if (path.startsWith('/proc/sys/')) {
    const nums = value.split(/\s+/);
    if (!nums.every((n) => /^-?\d+$/.test(n))) return 'Invalid argument';
    return nums.join('\t') + '\n';
  }
  return null;
}
