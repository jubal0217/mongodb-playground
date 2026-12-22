/**
 * systemd 252's text helpers (RHEL 9.8 ships 252-67.el9_8.6), ported from
 * src/basic/time-util.c, src/basic/format-util.c and src/basic/string-util.c of
 * redhat-plumbers/systemd-rhel9 v252-67.6. Timestamps here are in milliseconds since 1970, UTC;
 * the lab's servers run in UTC.
 */

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** `Wed 2026-12-09 15:45:28 UTC`, as in "Active: ... since". */
export function timestamp(ms: number): string {
  const d = new Date(ms);
  return (
    `${DAYS[d.getUTCDay()]} ${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`
  );
}

/** journalctl's short format: `Dec 09 15:45:28`. */
export function shortTime(ms: number): string {
  const d = new Date(ms);
  return (
    `${MONTHS[d.getUTCMonth()]} ${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  );
}

const US_SEC = 1_000_000;
const US_MIN = 60 * US_SEC;
const US_HOUR = 60 * US_MIN;
const US_DAY = 24 * US_HOUR;
const US_WEEK = 7 * US_DAY;
const US_MONTH = 2_629_800 * US_SEC;
const US_YEAR = 31_557_600 * US_SEC;

/** format_timestamp_relative(): `3s ago`, `1min 3s ago`, `2h 5min ago`. */
export function relative(nowMs: number, thenMs: number): string {
  const ago = nowMs >= thenMs;
  const d = Math.abs(nowMs - thenMs) * 1000;
  const s = ago ? 'ago' : 'left';
  const q = (a: number, b: number) => Math.floor(a / b);
  if (d >= US_YEAR) {
    const y = q(d, US_YEAR);
    const m = q(d % US_YEAR, US_MONTH);
    return `${y} ${y > 1 ? 'years' : 'year'} ${m} ${m > 1 ? 'months' : 'month'} ${s}`;
  }
  if (d >= US_MONTH) {
    const m = q(d, US_MONTH);
    const dd = q(d % US_MONTH, US_DAY);
    return `${m} ${m > 1 ? 'months' : 'month'} ${dd} ${dd > 1 ? 'days' : 'day'} ${s}`;
  }
  if (d >= US_WEEK) {
    const w = q(d, US_WEEK);
    const dd = q(d % US_WEEK, US_DAY);
    return `${w} ${w > 1 ? 'weeks' : 'week'} ${dd} ${dd > 1 ? 'days' : 'day'} ${s}`;
  }
  if (d >= 2 * US_DAY) return `${q(d, US_DAY)} days ${s}`;
  if (d >= 25 * US_HOUR) return `1 day ${q(d - US_DAY, US_HOUR)}h ${s}`;
  if (d >= 6 * US_HOUR) return `${q(d, US_HOUR)}h ${s}`;
  if (d >= US_HOUR) return `${q(d, US_HOUR)}h ${q(d % US_HOUR, US_MIN)}min ${s}`;
  if (d >= 5 * US_MIN) return `${q(d, US_MIN)}min ${s}`;
  if (d >= US_MIN) return `${q(d, US_MIN)}min ${q(d % US_MIN, US_SEC)}s ${s}`;
  if (d >= US_SEC) return `${q(d, US_SEC)}s ${s}`;
  if (d >= 1000) return `${q(d, 1000)}ms ${s}`;
  if (d > 0) return `${d}us ${s}`;
  return 'now';
}

const SPANS: [string, number][] = [
  ['y', US_YEAR],
  ['month', US_MONTH],
  ['w', US_WEEK],
  ['d', US_DAY],
  ['h', US_HOUR],
  ['min', US_MIN],
  ['s', US_SEC],
  ['ms', 1000],
  ['us', 1],
];

/** format_timespan(): `2.021s`, `29ms`, `1min 3.512s`. Both arguments in microseconds. */
export function timespan(us: number, accuracy: number): string {
  let t = Math.floor(us);
  if (t <= 0) return '0';
  const parts: string[] = [];
  for (const [suffix, unit] of SPANS) {
    if (t <= 0) break;
    if (t < accuracy && parts.length) break;
    if (t < unit) continue;
    const a = Math.floor(t / unit);
    let b = t % unit;
    if (t < US_MIN && b > 0) {
      let j = 0;
      for (let cc = unit; cc > 1; cc /= 10) j++;
      for (let cc = accuracy; cc > 1; cc /= 10) {
        b = Math.floor(b / 10);
        j--;
      }
      if (j > 0) {
        parts.push(`${a}.${String(b).padStart(j, '0')}${suffix}`);
        t = 0;
        break;
      }
    }
    parts.push(`${a}${suffix}`);
    t = b;
  }
  return parts.join(' ');
}

/** format_bytes(): `165.4M`, with 1024 steps and one decimal. */
export function bytes(n: number): string {
  const units: [string, number][] = [
    ['E', 1024 ** 6],
    ['P', 1024 ** 5],
    ['T', 1024 ** 4],
    ['G', 1024 ** 3],
    ['M', 1024 ** 2],
    ['K', 1024],
  ];
  for (const [suffix, f] of units) {
    if (n >= f) return `${Math.floor(n / f)}.${Math.floor((n * 10) / f) % 10}${suffix}`;
  }
  return `${n}B`;
}

/**
 * ascii_ellipsize_mem() in a UTF-8 locale: keeps `percent` of the room before "…" and the rest
 * from the end of the text.
 */
export function ellipsize(text: string, width: number, percent: number): string {
  if (text.length <= width) return text;
  if (width <= 0) return '';
  if (width === 1) return '…';
  const x = Math.floor(((width - 1) * percent + 50) / 100);
  const suffix = width - x - 1;
  return text.slice(0, x) + '…' + (suffix > 0 ? text.slice(text.length - suffix) : '');
}
