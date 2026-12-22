/**
 * Sorting as glibc does in the en_US.UTF-8 locale (ls, sort and bash's glob use strcoll).
 * Letters and digits decide first, ignoring case and punctuation: `_tmp` sorts as `tmp`, and
 * `WiredTigerHS.wt` before `WiredTiger.lock`. Accents count only after that, so `é` follows `e`.
 * Then lowercase goes before uppercase, then the bytes decide. An approximation of the locale's
 * tables that holds for the names the lab has.
 */
export function collate(a: string, b: string): number {
  const key = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[^\p{L}\p{N}]/gu, '');
  const ka = key(a);
  const kb = key(b);
  if (ka !== kb) return ka < kb ? -1 : 1;
  const ca = a.replace(/[^A-Za-z0-9]/g, '');
  const cb = b.replace(/[^A-Za-z0-9]/g, '');
  for (let i = 0; i < ca.length; i++) {
    if (ca[i] !== cb[i]) return ca[i]! > cb[i]! ? -1 : 1;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}
