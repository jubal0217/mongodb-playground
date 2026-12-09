import type { Playground } from './playground';

/**
 * The lab's wall clock. The web app passes the real time in as `start` when a lab opens, and with
 * each line typed (see `exec`), so dates follow real time; tests pass fixed ones. sim-core never
 * reads the machine's clock itself. The servers' timezone is UTC, as on a cloud image.
 */
export const now = (playground: Playground): number => playground.start + playground.clock;

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');

function parts(epoch: number) {
  const d = new Date(epoch * 1000);
  return {
    day: DAYS[d.getUTCDay()]!,
    mon: MONTHS[d.getUTCMonth()]!,
    date: d.getUTCDate(),
    time: `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`,
    year: d.getUTCFullYear(),
  };
}

/** C's ctime() without its newline: `Tue Dec  8 13:40:55 2026`. */
export function ctime(epoch: number): string {
  const p = parts(epoch);
  return `${p.day} ${p.mon} ${String(p.date).padStart(2)} ${p.time} ${p.year}`;
}

/** RFC 2822, as cloud-init stamps its files: `Tue, 08 Dec 2026 13:40:55 +0000`. */
export function rfc2822(epoch: number): string {
  const p = parts(epoch);
  return `${p.day}, ${two(p.date)} ${p.mon} ${p.year} ${p.time} +0000`;
}

/**
 * strftime's %c in the en_US.UTF-8 locale (`%a %d %b %Y %r %Z`), as dnf and rpm print dates:
 * `Wed 09 Dec 2026 09:47:26 AM UTC`.
 */
export function localeTime(epoch: number): string {
  const d = new Date(epoch * 1000);
  const h = d.getUTCHours();
  const p = parts(epoch);
  const clock = `${two(h % 12 || 12)}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`;
  return `${p.day} ${two(p.date)} ${p.mon} ${p.year} ${clock} ${h < 12 ? 'AM' : 'PM'} UTC`;
}

/** Python's str(timedelta): `0:41:07`, or `1 day, 2:03:04`. */
export function timedelta(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const days = Math.floor(s / 86400);
  const rest = s % 86400;
  const hms = `${Math.floor(rest / 3600)}:${two(Math.floor(rest / 60) % 60)}:${two(rest % 60)}`;
  return days ? `${days} day${days === 1 ? '' : 's'}, ${hms}` : hms;
}
