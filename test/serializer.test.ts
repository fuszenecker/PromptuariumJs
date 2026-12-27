// Version 1 of SERIALIZER_FORMAT.md (Promptuarium repository), with its test vectors

import { describe, expect, it } from 'vitest';
import {
  ConfigurationSignature,
  type DeserializedValue,
  deserialize,
  Element,
  encode,
  fromTree,
  type SerializableObject,
  serialize,
  toTree,
} from '../src/index.js';
import { bytes, hex, text } from './helpers.js';

const example = {
  key1: 'value1',
  key2: 1.5,
  key3: true,
  key4: ['value41', 'value42'],
  key5: { key51: 'value51' },
  key6: null,
};

const vector = hex(`
  6c 50 52 4d 54 3a 43 46 47 31 2d 4c 45 44 6b 65
  79 31 21 00 41 80 21 01 c6 76 61 6c 75 65 31 21
  03 84 6b 65 79 32 21 00 41 63 21 01 c8 00 00 00
  00 00 00 f8 3f 21 03 84 6b 65 79 33 21 00 41 01
  21 01 c1 01 21 03 84 6b 65 79 34 21 00 41 21 21
  01 e1 02 41 80 21 01 c7 76 61 6c 75 65 34 31 21
  03 a1 02 41 80 21 01 c7 76 61 6c 75 65 34 32 21
  03 80 84 6b 65 79 35 21 00 41 20 21 01 c5 6b 65
  79 35 31 21 00 41 80 21 01 c7 76 61 6c 75 65 35
  31 21 03 80 84 6b 65 79 36 21 00 41 00 21 01 00`);

const cfg = { signature: ConfigurationSignature };
const withoutEnd = vector.subarray(0, -1);
const unsupported = expect.objectContaining({ code: 'UNSUPPORTED_VALUE' });
const invalid = expect.objectContaining({ code: 'INVALID_FORMAT' });

const roundTrip = (value: SerializableObject) => deserialize(serialize(value));

function thrown(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }

  return undefined;
}

/** A node with the tag as metadata. */
const n = (tag: number, data: Uint8Array | number[] = [], ...children: Element[]) =>
  new Element({ data: Uint8Array.from(data), metadata: Uint8Array.of(tag), children });
const type = (code: number) => n(1, [code]);
const file = (...children: Element[]) => new Element({ metadata: text('PRMT:GEN1-LE'), children });
const member = (...children: Element[]) => file(n(0, text('a'), ...children));

describe('test vectors of the specification (9.1)', () => {
  it('the example', () => {
    expect(serialize(example, cfg)).toEqual(vector);
    expect(deserialize(vector, cfg)).toEqual(example);
  });

  it('the example as a general object differs in the signature only', () => {
    const expected = vector.slice();
    expected.set(text('GEN'), 6);
    expect(serialize(example)).toEqual(expected);
  });

  it('a BLOB member', () => {
    const value = { ...example, key7: hex('DEADBEEF') };
    const expected = bytes(withoutEnd, hex('84 6b 65 79 37 21 00 41 f0 21 01 c4 de ad be ef 21 03'), [0]);
    expect(serialize(value, cfg)).toEqual(expected);
    expect(deserialize(expected, cfg)).toEqual(value);
  });

  it('a comment is read over', () => {
    const commented = bytes(
      withoutEnd,
      hex(`84 6b 65 79 38 21 00 41 80 21 01 ce 74 68 65 20 65 69 67 68 74 68 20 6b 65 79 21 04
           c6 76 61 6c 75 65 38 21 03`),
      [0],
    );
    expect(commented.length).toBe(197);
    expect(deserialize(commented, cfg)).toEqual({ ...example, key8: 'value8' });
  });

  it('a file of version 2 is refused', () => {
    const version2 = hex('6c 50 52 4d 54 3a 47 45 4e 32 2d 4c 45 42 69 38 21 00 41 40 21 01 c1 fb 21 03 00');
    expect(() => deserialize(version2)).toThrow(/version 2/);
    version2[9] = 0x31; // signed as version 1, but it holds an INT8
    expect(() => deserialize(version2)).toThrow(/0x40/);
  });
});

describe('round trip', () => {
  it.each<[string, DeserializedValue]>([
    ['an empty string', ''],
    ['text with a BOM, a zero and an emoji', '\uFEFFá\0𝄞'],
    ['negative zero', -0],
    ['the largest number', Number.MAX_VALUE],
    ['the smallest number', Number.MIN_VALUE],
    ['an empty BLOB', new Uint8Array(0)],
    ['an empty array', []],
    ['an empty object', {}],
    ['a mixed, nested array', [1, [null, { b: [] }], 'x', Uint8Array.of(1)]],
  ])('%s', (_, value) => {
    expect(roundTrip({ value })).toEqual({ value });
  });

  it('an empty root', () => expect(roundTrip({})).toEqual({}));

  it('leaves out undefined members', () => expect(roundTrip({ a: undefined, b: 1 })).toEqual({ b: 1 }));

  it('a member named __proto__ is only a member', () => {
    const value = JSON.parse('{"__proto__": {"admin": true}}');
    const result = roundTrip(value);
    expect(Object.keys(result)).toEqual(['__proto__']);
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect((result as { admin?: unknown }).admin).toBeUndefined();
  });

  it('a Buffer comes back as a Uint8Array of its own', () => {
    const encoded = serialize({ value: Buffer.from('abc') });
    const { value } = deserialize(encoded);
    encoded.fill(0);
    expect(value).toEqual(text('abc'));
  });

  it('a signature of an application', () => {
    const signature = 'PRMT:MYAPP1';
    expect(deserialize(serialize(example, { signature }), { signature })).toEqual(example);
    expect(thrown(() => deserialize(serialize(example, { signature })))).toEqual(invalid);
  });
});

describe('writing refuses', () => {
  class Point {}
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;

  it.each<[string, unknown]>([
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['a bigint', 1n],
    ['a function', () => 1],
    ['a symbol', Symbol('x')],
    ['a Date', new Date(0)],
    ['a Map', new Map()],
    ['another typed array', new Uint16Array(1)],
    ['a class instance', new Point()],
    ['undefined in an array', [undefined]],
    ['a hole in an array', new Array(1)],
    ['a lone surrogate', '\ud800'],
    ['a lone surrogate in a name', { '\ud800': 1 }],
    ['a cycle', cycle],
  ])('%s', (_, value) => {
    expect(thrown(() => serialize({ value } as SerializableObject))).toEqual(unsupported);
  });

  it.each([[[]], ['text'], [null], [Uint8Array.of(1)]])('a root that is not an object: %j', (value) => {
    expect(thrown(() => toTree(value as unknown as SerializableObject))).toEqual(unsupported);
  });

  it('names the place of the value', () => {
    expect(() => serialize({ a: [{ b: NaN }] })).toThrow('$.a[0].b');
  });

  it.each(['', 'PRMT:TOO-LONG-16', 'é', 'PRMT:GEN2-LE'])('the signature "%s"', (signature) => {
    expect(() => serialize({}, { signature })).toThrow(RangeError);
  });
});

describe('reading refuses', () => {
  it.each<[string, Element]>([
    ['another signature', new Element({ metadata: text('PRMT:GEN1') })],
    ['no signature', new Element()],
    ['a root with data', new Element({ metadata: text('PRMT:GEN1-LE'), data: text('x') })],
    ['a TYPE node in the root', file(type(0))],
    ['an ITEM node in the root', file(n(2, [], type(0)))],
    ['an unknown tag', file(n(5))],
    ['a tag of two bytes', file(new Element({ metadata: Uint8Array.of(0, 0) }))],
    ['a node without metadata', file(new Element({ data: text('a') }))],
    ['a holder without a type', member()],
    ['a holder whose first child is a comment', member(n(4), type(0))],
    ['an empty type', member(n(1))],
    ['a type of two bytes', member(n(1, [0, 0]))],
    ['a type with a child', member(n(1, [0], n(4)))],
    ['a second type', member(type(0), type(0))],
    ['a reserved type', member(type(0x60), n(3, [0]))],
    ['a type of version 2', member(type(0x42), n(3, [0, 0, 0, 0]))],
    ['a null with a value', member(type(0), n(3))],
    ['a boolean without a value', member(type(1))],
    ['a boolean with two values', member(type(1), n(3, [1]), n(3, [1]))],
    ['a boolean of 2', member(type(1), n(3, [2]))],
    ['an empty boolean', member(type(1), n(3))],
    ['a value with a child', member(type(1), n(3, [1], n(4)))],
    ['a short number', member(type(0x63), n(3, [0, 0, 0, 0]))],
    ['a NaN', member(type(0x63), n(3, [0, 0, 0, 0, 0, 0, 0xf8, 0x7f]))],
    ['an infinity', member(type(0x63), n(3, [0, 0, 0, 0, 0, 0, 0xf0, 0x7f]))],
    ['invalid UTF-8 in a string', member(type(0x80), n(3, [0xff]))],
    ['invalid UTF-8 in a name', file(n(0, [0xff], type(0)))],
    ['invalid UTF-8 in a comment', file(n(4, [0xff]))],
    ['a comment with a child', file(n(4, [], n(4)))],
    ['an item in an object', member(type(0x20), n(2, [], type(0)))],
    ['a name in an array', member(type(0x21), n(0, [], type(0)))],
    ['an item with data', member(type(0x21), n(2, [1], type(0)))],
  ])('%s', (_, tree) => {
    expect(thrown(() => fromTree(tree))).toEqual(invalid);
  });

  it('names the place of the problem', () => {
    expect(() => fromTree(member(type(1), n(4), n(3, [2])))).toThrow('/0/2');
  });
});

it('of repeated names the last one wins', () => {
  const value = (number: number) => n(0, text('a'), type(1), n(3, [number]));
  expect(fromTree(file(value(1), value(0)))).toEqual({ a: false });
});

it('comments may be anywhere but first in a holder', () => {
  const comment = () => n(4, text('note'));
  const array = n(0, text('a'), type(0x21), comment(), n(2, [], type(0), comment()), comment());
  expect(fromTree(file(comment(), array, comment()))).toEqual({ a: [null] });
});

describe('limits', () => {
  function nested(depth: number): SerializableObject {
    let value: SerializableObject = {};

    for (let level = 0; level < depth; level++) {
      value = { a: value };
    }

    return value;
  }

  it('64 levels by default', () => {
    expect(roundTrip(nested(64))).toEqual(nested(64));
    expect(thrown(() => serialize(nested(65)))).toEqual(unsupported);

    const deeper = serialize(nested(65), { maxDepth: 65 });
    expect(thrown(() => deserialize(deeper))).toMatchObject({ code: 'LIMIT_EXCEEDED' });
    expect(deserialize(deeper, { maxDepth: 65 })).toEqual(nested(65));
  });

  it('the size and the number of nodes', () => {
    expect(thrown(() => deserialize(vector, { ...cfg, maxBytes: 159 }))).toMatchObject({ code: 'LIMIT_EXCEEDED' });
    expect(thrown(() => deserialize(vector, { ...cfg, maxNodes: 10 }))).toMatchObject({ code: 'LIMIT_EXCEEDED' });

    // Chunks of 512 KiB, one above the 16 MiB allowed by default
    const large = new Uint8Array(33 * (1 + 2 ** 19));
    for (let offset = 0; offset < large.length; offset += 1 + 2 ** 19) {
      large[offset] = offset === 0 ? 0x5f : 0x1f;
    }
    expect(thrown(() => deserialize(large))).toMatchObject({ code: 'LIMIT_EXCEEDED' });
  });
});

it('toTree and fromTree are the tree forms', () => {
  expect(encode(toTree(example, cfg))).toEqual(vector);
  expect(fromTree(toTree(example))).toEqual(example);
});
