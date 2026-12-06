import type { Playground } from './playground';

/** A number in [0, 1) from the playground's seed (mulberry32). Moves the seed, so replays stay identical. */
export function nextRandom(playground: Playground): number {
  let t = (playground.seed = (playground.seed + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
