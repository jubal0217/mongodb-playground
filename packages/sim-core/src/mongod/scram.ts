/**
 * Passwords as mongod keeps them for SCRAM-SHA-256 (RFC 5802 and 7677): a random salt and a key
 * made from the password in 15,000 rounds, mongod's default. The password itself is never stored.
 * SHA-256 is written out here because the browser's own is asynchronous, and commands are not.
 */
export interface Credential {
  /** Bytes in hex. */
  salt: string;
  rounds: number;
  storedKey: string;
}

export const ROUNDS = 15000;
export const SALT_BYTES = 28;

/** The first 32 bits of the fractions of the cube roots of the first 64 primes, and square roots of 8. */
const [K, H0] = constants();

function constants(): [Uint32Array, Uint32Array] {
  const k = new Uint32Array(64);
  const h = new Uint32Array(8);
  const bits = (x: number) => (x - Math.floor(x)) * 2 ** 32;
  let n = 0;
  for (let p = 2; n < 64; p++) {
    let prime = true;
    for (let d = 2; d * d <= p; d++) if (p % d === 0) prime = false;
    if (!prime) continue;
    if (n < 8) h[n] = bits(Math.sqrt(p));
    k[n++] = bits(Math.cbrt(p));
  }
  return [k, h];
}

const w = new Uint32Array(64);

/** SHA-256's step for one block of 16 words, added into `state`. */
function compress(state: Uint32Array, block: Uint32Array): void {
  w.set(block);
  for (let i = 16; i < 64; i++) {
    const x = w[i - 15]!;
    const y = w[i - 2]!;
    const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
    const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
    w[i] = w[i - 16]! + s0 + w[i - 7]! + s1;
  }
  let [a, b, c, d, e, f, g, h] = state as unknown as number[] as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  for (let i = 0; i < 64; i++) {
    const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const t1 = (h + s1 + ((e & f) ^ (~e & g)) + K[i]! + w[i]!) | 0;
    const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g;
    g = f;
    f = e;
    e = (d + t1) | 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) | 0;
  }
  [a, b, c, d, e, f, g, h].forEach((v, i) => (state[i] = state[i]! + v));
}

/** SHA-256 going on from `state`, which has taken in `before` bytes already. */
function digest(bytes: Uint8Array, state = H0, before = 0): Uint8Array {
  const h = Uint32Array.from(state);
  const padded = new Uint8Array(((bytes.length + 72) >> 6) << 6);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 4, (before + bytes.length) * 8);
  const block = new Uint32Array(16);
  for (let at = 0; at < padded.length; at += 64) {
    for (let i = 0; i < 16; i++) block[i] = view.getUint32(at + i * 4);
    compress(h, block);
  }
  const out = new Uint8Array(32);
  const words = new DataView(out.buffer);
  h.forEach((v, i) => words.setUint32(i * 4, v));
  return out;
}

export const sha256 = (bytes: Uint8Array): Uint8Array => digest(bytes);

/** HMAC-SHA-256 for one key, with the two blocks made from the key taken in once. */
function hmac(key: Uint8Array): (message: Uint8Array) => Uint8Array {
  const k = new Uint8Array(64);
  k.set(key.length > 64 ? digest(key) : key);
  const start = (pad: number) => {
    const state = Uint32Array.from(H0);
    const view = new DataView(k.map((b) => b ^ pad).buffer);
    compress(
      state,
      Uint32Array.from({ length: 16 }, (_, i) => view.getUint32(i * 4)),
    );
    return state;
  };
  const [inner, outer] = [start(0x36), start(0x5c)];
  return (message) => digest(digest(message, inner, 64), outer, 64);
}

/** UTF-8. Half a surrogate pair becomes U+FFFD, as in TextEncoder. */
const utf8 = (s: string) =>
  Uint8Array.from(
    [...s].flatMap((ch) => {
      const c = ch.codePointAt(0)!;
      if (c < 0x80) return [c];
      if (c < 0x800) return [0xc0 | (c >> 6), 0x80 | (c & 63)];
      if (c >= 0xd800 && c < 0xe000) return [0xef, 0xbf, 0xbd];
      const low = [0x80 | ((c >> 6) & 63), 0x80 | (c & 63)];
      return c < 0x10000
        ? [0xe0 | (c >> 12), ...low]
        : [0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), ...low];
    }),
  );
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const bytesOf = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));

/** The key mongod stores for a password: H(HMAC(PBKDF2(password, salt, rounds), "Client Key")). */
function storedKey(password: string, salt: string, rounds: number): string {
  const mac = hmac(utf8(password.normalize('NFKC')));
  let u = mac(Uint8Array.of(...bytesOf(salt), 0, 0, 0, 1));
  const salted = Uint8Array.from(u);
  for (let i = 1; i < rounds; i++) {
    u = mac(u);
    for (let j = 0; j < 32; j++) salted[j]! ^= u[j]!;
  }
  return hex(sha256(hmac(salted)(utf8('Client Key'))));
}

export function credential(password: string, salt: string, rounds = ROUNDS): Credential {
  return { salt, rounds, storedKey: storedKey(password, salt, rounds) };
}

export const matches = (password: string, c: Credential): boolean =>
  storedKey(password, c.salt, c.rounds) === c.storedKey;
