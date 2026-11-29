export class Rng {
  private state: number;

  constructor(seed: number) {
    // mulberry32 state, seed coerced to uint32
    this.state = seed >>> 0;
  }

  random(): number {
    // mulberry32
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  randint(a: number, b: number): number {
    // inclusive both ends
    return a + Math.floor(this.random() * (b - a + 1));
  }

  randrange(n: number): number {
    // [0,n)
    return Math.floor(this.random() * n);
  }

  gauss(mu: number, sigma: number): number {
    // Box–Muller, no cached spare: always 2 random() calls
    const u1 = this.random();
    const u2 = this.random();
    // shortcut: Math.log/cos may differ in the last bit across engines, so output is identical per engine only. Swap in own log/cos if cross-device project files arrive (analog brief §6).
    return mu + sigma * Math.sqrt(-2 * Math.log(1 - u1)) * Math.cos(2 * Math.PI * u2);
  }

  expovariate(lambda: number): number {
    return -Math.log(1 - this.random()) / lambda;
  }

  choice<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.random() * arr.length)];
  }

  shuffle<T>(arr: T[]): void {
    // Fisher–Yates from the end, in place
    for (let i = arr.length - 1; i > 0; i--) {
      const j = this.randrange(i + 1);
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
  }
}

export function hashSeed(globalSeed: number, regionId: number): number {
  // uint32 mix
  let h = (globalSeed >>> 0) ^ Math.imul(regionId | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 16), 0x21f0aaad);
  h = Math.imul(h ^ (h >>> 15), 0x735a2d97);
  return (h ^ (h >>> 15)) >>> 0;
}
