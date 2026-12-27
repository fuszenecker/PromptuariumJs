// The built package in any runtime, without dependencies: node, deno run or bun, then test/smoke.mjs

import { decodeStream, deserialize, encode, encodeChunks, serialize, toTree } from '../dist/index.js';

function check(condition, message) {
  if (!condition) {
    throw new Error(`Failed: ${message}`);
  }
}

const value = { name: 'árvíztűrő', list: [1.5, true, null, { a: '𝄞' }] };
const bytes = serialize(value);
check(JSON.stringify(deserialize(bytes)) === JSON.stringify(value), 'serializer');

const tree = toTree({ blob: new Uint8Array(200_000).fill(7) });
const { tree: streamed } = await decodeStream(ReadableStream.from(encodeChunks(tree)));
check(streamed.structurallyEquals(tree), 'Web stream');
check(encode(streamed).length === encode(tree).length, 'encoding');

console.log('OK');
