// Random and damaged input: only a PromptuariumError may come out of it. FUZZ_ROUNDS sets the number of the rounds.

import { expect, it } from 'vitest';
import { type DecodeResult, Decoder, decode, deserialize, encode, PromptuariumError, serialize } from '../src/index.js';
import { randomizer } from './random.js';

const Rounds = Number(process.env.FUZZ_ROUNDS ?? 5000);

const sample = serialize({
  text: 'árvíztűrő',
  numbers: [1, -2.5, 1e300],
  nested: { flag: true, nothing: null, list: [[], {}] },
  blob: new Uint8Array(100).fill(7),
});

/** Random bytes, or the sample with a few bytes changed, removed or repeated. */
function input(next: (limit: number) => number): Uint8Array {
  if (next(2) === 0) {
    // Mostly short payloads, so that the navigation is exercised too
    return Uint8Array.from({ length: next(200) }, () => (next(3) === 0 ? next(256) : (next(8) << 5) | next(3)));
  }

  const damaged = [...sample];

  for (let count = next(4); count >= 0; count--) {
    const at = next(damaged.length);

    switch (next(3)) {
      case 0:
        damaged[at] = next(256);
        break;
      case 1:
        damaged.splice(at, 1 + next(5));
        break;
      default:
        damaged.splice(at, 0, ...damaged.slice(at, at + 1 + next(20)));
    }
  }

  return Uint8Array.from(damaged);
}

/** The result, or the code of the PromptuariumError; any other error fails the test. */
function attempt<T>(action: () => T): T | string {
  try {
    return action();
  } catch (error) {
    if (error instanceof PromptuariumError) {
      return error.code;
    }

    throw error;
  }
}

function decodeInPieces(bytes: Uint8Array, next: (limit: number) => number): DecodeResult {
  const decoder = new Decoder();
  let offset = 0;

  while (offset < bytes.length && !decoder.done) {
    offset += decoder.push(bytes.subarray(offset, offset + 1 + next(7)));
  }

  return { tree: decoder.finish(), consumed: decoder.consumed };
}

it(`decodes or refuses ${Rounds} random inputs`, () => {
  let decoded = 0;
  let deserialized = 0;

  for (let seed = 1; seed <= Rounds; seed++) {
    const next = randomizer(seed);
    const bytes = input(next);
    const whole = attempt(() => decode(bytes));
    const pieces = attempt(() => decodeInPieces(bytes, next));

    if (typeof whole === 'string') {
      expect(pieces, `seed ${seed}`).toBe(whole);
    } else {
      decoded++;

      if (typeof pieces === 'string') {
        expect.fail(`seed ${seed}: ${pieces}, but only in pieces`);
      }

      expect(pieces.consumed, `seed ${seed}`).toBe(whole.consumed);
      expect(pieces.tree.structurallyEquals(whole.tree), `seed ${seed}`).toBe(true);
      expect(decode(encode(whole.tree)).tree.structurallyEquals(whole.tree), `seed ${seed}`).toBe(true);
    }

    const value = attempt(() => deserialize(bytes));

    if (typeof value !== 'string') {
      deserialized++;
      expect(deserialize(serialize(value)), `seed ${seed}`).toEqual(value);
    }
  }

  // The inputs are neither all good nor all bad
  expect(decoded).toBeGreaterThan(Rounds / 10);
  expect(decoded).toBeLessThan(Rounds);
  expect(deserialized).toBeGreaterThan(0);
  expect(deserialized).toBeLessThan(decoded);
});
