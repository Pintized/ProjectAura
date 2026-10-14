/** Deterministic randomness so fabricated data is stable across reloads and test runs. */
export type Rng = () => number

/** mulberry32: tiny, fast, good-enough PRNG for demo data (NOT for security). */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** FNV-1a 32-bit string hash → PRNG seed. */
export function hashString(value: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

export const between = (rng: Rng, min: number, max: number) => min + rng() * (max - min)
export const intBetween = (rng: Rng, min: number, max: number) => Math.floor(between(rng, min, max + 1))
export const chance = (rng: Rng, p: number) => rng() < p
export function pick<T>(rng: Rng, items: readonly T[]): T {
  const item = items[Math.floor(rng() * items.length)]
  if (item === undefined) throw new Error('pick() from empty list')
  return item
}
