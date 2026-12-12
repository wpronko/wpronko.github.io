// Small seeded PRNG utilities. mulberry32 is fast, has a full 2^32 period,
// and is good enough for visual variation (not for anything cryptographic).

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Rng {
  constructor(seed) {
    this.next = mulberry32(seed);
    this._spare = null;
  }
  float() { return this.next(); }
  range(a, b) { return a + (b - a) * this.next(); }
  int(a, b) { return a + Math.floor(this.next() * (b - a + 1)); } // inclusive
  chance(p) { return this.next() < p; }
  pick(list) { return list[Math.floor(this.next() * list.length)]; }
  sign() { return this.next() < 0.5 ? -1 : 1; }
  normal() {
    if (this._spare !== null) { const s = this._spare; this._spare = null; return s; }
    let u = 0, v = 0;
    while (u === 0) u = this.next();
    v = this.next();
    const r = Math.sqrt(-2 * Math.log(u));
    this._spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  }
  weighted(entries) { // [[value, weight], ...]
    let total = 0;
    for (const [, w] of entries) total += w;
    let x = this.next() * total;
    for (const [v, w] of entries) { if ((x -= w) <= 0) return v; }
    return entries[entries.length - 1][0];
  }
  // Derive an independent stream so adding draws in one organ
  // does not reshuffle every organ generated after it.
  fork() { return new Rng((this.next() * 4294967296) >>> 0); }
}

export function randomSeed() {
  if (globalThis.crypto?.getRandomValues) {
    return globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
  }
  return (Math.random() * 4294967296) >>> 0;
}

export const seedToString = (seed) => (seed >>> 0).toString(36).padStart(7, '0');
export const seedFromString = (s) => {
  const n = parseInt(String(s), 36);
  return Number.isFinite(n) && n >= 0 && n <= 0xffffffff ? n >>> 0 : null;
};
