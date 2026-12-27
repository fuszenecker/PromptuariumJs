/** A deterministic generator (mulberry32): a failure can be repeated from its seed. Returns integers below the limit. */
export function randomizer(seed: number): (limit: number) => number {
  let state = seed;

  return (limit) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32) * limit);
  };
}
