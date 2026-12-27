# promptuarium

TypeScript / JavaScript implementation of **Promptuarium**, a space-efficient, streamable binary container for trees.

A Promptuarium tree is a tree of nodes, where every node has a **data** and a **metadata** byte sequence and an ordered list of **children**. That is all: the format defines the structure, the meaning of the bytes is up to you. The structure is always preserved, empty nodes included.

- Byte-identical with the reference implementation ([Promptuarium](https://github.com/fuszenecker/Promptuarium), .NET), following the [specification](https://github.com/fuszenecker/Promptuarium/blob/master/BINARY_FORMAT.md).
- Streaming: decode from Node streams, Web `ReadableStream`s or any (async) iterable of `Uint8Array`; encode in blocks.
- Arbitrarily deep trees, no recursion; limits for untrusted input.
- Serializer: stores plain objects, like JSON, but with raw bytes too ([format](https://github.com/fuszenecker/Promptuarium/blob/master/SERIALIZER_FORMAT.md), version 1).
- No dependencies; ESM; runs in Node.js (22+), browsers, Deno and Bun.

## Installation

```sh
npm install github:fuszenecker/PromptuariumJs
```

The package is not in the npm registry; npm builds it from this repository.

## Storing objects

```ts
import { deserialize, serialize } from 'promptuarium';

const bytes = serialize({
  name: 'Cicero',
  works: ['De re publica', 'De legibus'],
  active: false,
  portrait: new Uint8Array([0xff, 0xd8]), // stored as it is, not as base64
});

deserialize(bytes).name; // 'Cicero'
```

For the same members in the same order the bytes are identical with the ones of Promptuarium.Serializer (.NET).

| JavaScript             | Stored as                                   |
| ---------------------- | ------------------------------------------- |
| `null`                 | `NULL`                                      |
| `boolean`              | `BOOLEAN`                                   |
| `number`               | `FLOAT64`                                   |
| `string`               | `UTF8_STRING`                               |
| `Uint8Array`, `Buffer` | `BLOB` (comes back as a `Uint8Array`)       |
| array                  | `ARRAY`                                     |
| plain object           | `OBJECT` (`undefined` members are left out) |
- **Nothing is lost silently.** `NaN`, infinities, bigints, `Date`s, other class instances and lone surrogates throw `UNSUPPORTED_VALUE`, with the place of the value (`$.works[1]`). Convert them first, e.g. a `Date` to a string.
- **Files are checked.** A damaged file, or one with another signature, throws `INVALID_FORMAT`. Comments are checked and skipped.
- **Limits.** By default 64 levels, 16 MiB and 1 000 000 nodes: see `maxDepth`, `maxBytes` and `maxNodes`.
- **Only version 1.** Files of version 2 (typed integers, decimals, dates, …) are refused. The .NET library writes version 2 for integers, unless they are declared as `Float64`.
- **Order.** JavaScript puts names that look like an index (`"0"`, `"42"`) before the others, so such members can change places.

A configuration file has another signature, and an application can have its own (1 to 15 ASCII characters). The reader accepts only the one it is given:

```ts
import { ConfigurationSignature } from 'promptuarium';

const settings = deserialize(await readFile('settings.prmt'), { signature: ConfigurationSignature });
```

`toTree` and `fromTree` do the same with a tree instead of bytes.

## Trees

```ts
import { decode, Element, encode } from 'promptuarium';

const utf8 = new TextEncoder();

const tree = new Element({
  data: utf8.encode('root'),
  children: [
    new Element({ data: utf8.encode('first'), metadata: utf8.encode('text/plain') }),
    new Element(), // an empty node, preserved like any other node
  ],
});

const bytes = encode(tree); // Uint8Array
const { tree: decoded } = decode(bytes);

decoded.structurallyEquals(tree); // true
```

Contents are `Uint8Array`s (a Node.js `Buffer` is one as well). An absent and an empty content are the same: an empty `Uint8Array`.

### Tree operations

```ts
const root = new Element();
const child = new Element({ data: utf8.encode('child') });

root.add(child); // append (a node with another parent is moved)
root.insert(0, new Element()); // insert at a position
root.at(1); // the child at a position (RangeError if there is none)
root.detach(child); // detach and return a child
child.parent; // null
root.walk((node, ancestors) => console.log(ancestors.length, node.toString()));
root.clone(); // deep copy
```

A node has at most one parent, and cycles are refused (`PromptuariumError` with code `INVALID_OPERATION`).

### Streams

```ts
import { decodeStream, decodeTrees, encodeChunks } from 'promptuarium';

// Decode one tree from a Node stream, a Web ReadableStream or an (async) iterable of Uint8Array
const { tree, rest } = await decodeStream(response.body);

// Decode trees that follow each other in a stream
for await (const tree of decodeTrees(socket)) {
  // ...
}

// Encode in blocks of at most 64 KiB
const stream = ReadableStream.from(encodeChunks(tree));
```

The decoder never consumes bytes after the terminator of a tree. `decodeStream` returns the bytes of the last chunk after the terminator as `rest`; to read several trees from the same source, use `decodeTrees`. For a byte array, `decode` returns the number of bytes `consumed`, so the next tree starts there.

For full control, the push-based `Decoder` can be fed with bytes directly:

```ts
const decoder = new Decoder();
decoder.push(firstBytes); // returns the number of bytes consumed
decoder.push(moreBytes);
if (decoder.done) {
  const tree = decoder.finish();
}
```

### Untrusted input

```ts
decode(bytes, { maxBytes: 10 * 1024 * 1024, maxNodes: 100_000 });
```

Exceeding a limit throws a `PromptuariumError` with code `LIMIT_EXCEEDED`. Invalid streams throw `ABOVE_ROOT` (navigating above the root) or `UNEXPECTED_END` (the stream ends inside a payload).

### Signature

A file can start with a fixed signature, so that it can be recognized e.g. by the `file` command (specification, section 10):

```ts
import { ElementBuilder } from 'promptuarium';

const root = new ElementBuilder().withSignature(utf8.encode('PRMT')).withChildren(content).build();
// encode(root) starts with 64 50 52 4D 54
```

## Development

```sh
npm install
npm test               # unit tests with the test vectors of the specifications, and a fuzz test
npm run test:interop   # cross-checks with pedit and pcfg (the .NET reference tools), if ../Promptuarium is built
npm run lint
npm run typecheck
npm run build
```

`test:interop` writes random trees and objects with this implementation, and checks that the reference implementation reads the same from them, writes the same bytes, and vice versa. Set `PEDIT` and `PCFG` to the paths of `pedit.dll` and `pcfg.dll` if the reference implementation is not checked out next to this repository.

The fuzz test decodes random and damaged input; `FUZZ_ROUNDS=100000 npm test` runs it longer.

## License

MIT
