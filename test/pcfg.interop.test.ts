// Cross-checks the serializer with pcfg, the command line tool of Promptuarium.Serializer (Promptuarium repository,
// tools/PCfg). Set PCFG to the path of pcfg.dll; by default the sibling checkout ../Promptuarium is used.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  deserialize,
  GeneralSignature,
  type SerializableObject,
  type SerializableValue,
  serialize,
} from '../src/index.js';
import { sameBytes } from './helpers.js';
import { randomizer } from './random.js';

// INTEROP_ROUNDS sets the number of the random objects
const Seeds = Array.from({ length: Number(process.env.INTEROP_ROUNDS ?? 20) }, (_, index) => index + 1);

const run = promisify(execFile);
const pcfg =
  process.env.PCFG ?? resolve(import.meta.dirname, '../../Promptuarium/tools/PCfg/bin/Debug/net10.0/pcfg.dll');

const pcfgRun = async (...args: string[]) =>
  (await run('dotnet', [pcfg, ...args, '--signature', GeneralSignature])).stdout;

function randomValue(next: (limit: number) => number, depth: number): SerializableValue {
  switch (next(depth < 5 ? 7 : 4)) {
    case 0:
      return null;
    case 1:
      return next(2) === 0;
    case 2:
      return (next(2 ** 32) - 2 ** 31) / 2 ** next(40);
    case 3:
      return Array.from({ length: next(40) }, () => ['a', 'é', '\n', '"', '𝄞', ':', ' '][next(7)]).join('');
    case 4:
      return Array.from({ length: next(5) }, () => randomValue(next, depth + 1));
    default:
      return randomObject(next, depth + 1);
  }
}

function randomObject(next: (limit: number) => number, depth: number): SerializableObject {
  return Object.fromEntries(
    Array.from({ length: next(6) + (depth === 0 ? 3 : 0) }, (_, index) => [`k${index}é`, randomValue(next, depth)]),
  );
}

describe.skipIf(!existsSync(pcfg))('cross-check with pcfg (C# reference implementation)', () => {
  let directory: string;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'promptuarium-'));
  });

  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it.each(Seeds)('random object %i: both write the same bytes, and read them', async (seed) => {
    const value = randomObject(randomizer(seed), 0);
    const file = join(directory, `${seed}.prmt`);
    await writeFile(file, serialize(value));

    await pcfgRun('check', file, '--strict');
    expect(JSON.parse(await pcfgRun('export', file, '--json'))).toEqual(value);

    const source = join(directory, `${seed}.json`);
    const imported = join(directory, `${seed}-imported.prmt`);
    await writeFile(source, JSON.stringify(value));
    await pcfgRun('import', imported, source, '--json');
    const written = await readFile(imported);
    expect(deserialize(written)).toEqual(value);
    expect(sameBytes(serialize(value), written)).toBe(true);
  });

  it('writes the same bytes as C#', async () => {
    const file = join(directory, 'same.prmt');
    await pcfgRun('new', file);
    await pcfgRun('set', file, 'name', 'string:árvíz');
    await pcfgRun('set', file, 'rate', 'number:0.1');
    await pcfgRun('set', file, 'zero', 'number:-0');
    await pcfgRun('set', file, 'on', 'bool:true');
    await pcfgRun('set', file, 'none', 'null');
    await pcfgRun('set', file, 'raw', 'hex:DEADBEEF');
    await pcfgRun('set', file, 'inner', 'json:{"list":["a",[],{}]}');

    const value = {
      name: 'árvíz',
      rate: 0.1,
      zero: -0,
      on: true,
      none: null,
      raw: Uint8Array.of(0xde, 0xad, 0xbe, 0xef),
      inner: { list: ['a', [], {}] },
    };
    const written = await readFile(file);

    expect(deserialize(written)).toEqual(value);
    expect(sameBytes(serialize(value), written)).toBe(true);
  });
});
