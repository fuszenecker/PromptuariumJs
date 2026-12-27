import { ElementBuilder, MaxSignatureLength } from './builder.js';
import { type DecodeOptions, decode } from './decoder.js';
import { Element } from './element.js';
import { encode } from './encoder.js';
import { PromptuariumError } from './errors.js';

// Version 1 of SERIALIZER_FORMAT.md in the Promptuarium repository.

/** The signature of general objects, the default. */
export const GeneralSignature = 'PRMT:GEN1-LE';

/** The signature of configuration files. */
export const ConfigurationSignature = 'PRMT:CFG1-LE';

/** A value that version 1 of the serializer format can hold. */
export type SerializableValue =
  | null
  | boolean
  | number
  | string
  | Uint8Array
  | readonly SerializableValue[]
  | SerializableObject;

/** An object of serializable values. Members that are `undefined` are left out, as in JSON. */
export interface SerializableObject {
  readonly [name: string]: SerializableValue | undefined;
}

/** A value read by {@link deserialize}. */
export type DeserializedValue =
  | null
  | boolean
  | number
  | string
  | Uint8Array
  | DeserializedValue[]
  | DeserializedObject;

/** An object read by {@link deserialize}. */
export interface DeserializedObject {
  [name: string]: DeserializedValue;
}

/** Options of {@link serialize} and {@link toTree}. */
export interface SerializeOptions {
  /** The signature of the file: 1 to 15 ASCII characters (default: {@link GeneralSignature}). */
  signature?: string;
  /** The deepest nesting written; it also stops cycles (default: 64). */
  maxDepth?: number;
}

/** Options of {@link fromTree}. */
export interface FromTreeOptions {
  /** The only signature accepted (default: {@link GeneralSignature}). */
  signature?: string;
  /** The deepest nesting read (default: 64). */
  maxDepth?: number;
}

/** Options of {@link deserialize}. The default limits are 16 MiB (`maxBytes`) and 1 000 000 nodes (`maxNodes`). */
export interface DeserializeOptions extends FromTreeOptions, DecodeOptions {}

const DefaultMaxDepth = 64;
const DefaultLimits: DecodeOptions = { maxBytes: 16 * 1024 * 1024, maxNodes: 1_000_000 };

// Metadata tags: the whole metadata of every node except the root
const Tag = { Name: 0x00, Type: 0x01, Item: 0x02, Value: 0x03, Comment: 0x04 } as const;

// Type codes: the data of a TYPE node
const Type = {
  Null: 0x00,
  Boolean: 0x01,
  Object: 0x20,
  Array: 0x21,
  Float64: 0x63,
  Utf8String: 0x80,
  Blob: 0xf0,
} as const;

// Web standard classes of every runtime, declared here because the package is built without DOM and Node types
declare const TextEncoder: new () => { encode(text: string): Uint8Array };
declare const TextDecoder: new (
  label: string,
  options: { fatal: boolean; ignoreBOM: boolean },
) => { decode(bytes: Uint8Array): string };

const Empty = new Uint8Array(0);
const utf8Encoder = new TextEncoder();
// A BOM is a part of the text, it must not disappear
const utf8Decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * Stores an object in the bytes of a Promptuarium file (SERIALIZER_FORMAT.md, version 1), byte-identical with
 * Promptuarium.Serializer (.NET) for the same members in the same order.
 *
 * Every number is stored as FLOAT64, a Uint8Array as raw bytes (BLOB). Values that would not come back (NaN, infinities,
 * bigints, functions, class instances such as Date) are refused.
 *
 * @example
 * const bytes = serialize({ name: 'Cicero', works: ['De re publica'], active: false });
 */
export function serialize(value: SerializableObject, options?: SerializeOptions): Uint8Array {
  return encode(toTree(value, options));
}

/**
 * Reads the object from the bytes of a Promptuarium file (SERIALIZER_FORMAT.md, version 1). Comments are checked and
 * skipped. Bytes after the end of the tree are ignored, as {@link decode} does.
 */
export function deserialize(bytes: Uint8Array, options: DeserializeOptions = {}): DeserializedObject {
  const { tree } = decode(bytes, {
    maxBytes: options.maxBytes ?? (DefaultLimits.maxBytes as number),
    maxNodes: options.maxNodes ?? (DefaultLimits.maxNodes as number),
  });
  return fromTree(tree, options);
}

/** Stores an object in a tree, see {@link serialize}. */
export function toTree(value: SerializableObject, options: SerializeOptions = {}): Element {
  if (!isPlainObject(value)) {
    throw unsupported('$', 'the root has to be a plain object');
  }

  return new ElementBuilder()
    .withSignature(signatureBytes(options.signature))
    .withChildren(...members(value, '$', 1, options.maxDepth ?? DefaultMaxDepth))
    .build();
}

/** Reads the object from a tree, see {@link deserialize}. */
export function fromTree(root: Element, options: FromTreeOptions = {}): DeserializedObject {
  const expected = options.signature ?? GeneralSignature;
  signatureBytes(expected);
  const found = String.fromCharCode(...root.metadata.subarray(0, MaxSignatureLength + 1));

  if (found !== expected) {
    const version2 = found === expected.replace(/^(PRMT:(?:GEN|CFG))1-LE$/, '$12-LE');
    throw invalid(
      '/',
      version2
        ? `the file is of version 2 ("${found}"), only version 1 is supported`
        : `the signature is ${JSON.stringify(found)}, not "${expected}"`,
    );
  }

  if (root.data.length > 0) {
    throw invalid('/', 'the root has data');
  }

  return readObject(root, 0, '', 1, options.maxDepth ?? DefaultMaxDepth);
}

// ---------------------------------------------------------------- writing

function members(value: object, path: string, depth: number, maxDepth: number): Element[] {
  const result: Element[] = [];

  for (const [name, member] of Object.entries(value)) {
    if (member !== undefined) {
      const memberPath = `${path}.${name}`;
      result.push(holder(Tag.Name, text(name, memberPath), member, memberPath, depth, maxDepth));
    }
  }

  return result;
}

function holder(tag: number, name: Uint8Array, value: unknown, path: string, depth: number, maxDepth: number): Element {
  if (depth > maxDepth) {
    throw unsupported(path, `nested deeper than ${maxDepth} levels (or it contains a cycle)`);
  }

  const node = (type: number, ...content: Element[]) =>
    new Element({
      data: name,
      metadata: Uint8Array.of(tag),
      children: [leaf(Tag.Type, Uint8Array.of(type)), ...content],
    });

  switch (typeof value) {
    case 'boolean':
      return node(Type.Boolean, leaf(Tag.Value, Uint8Array.of(value ? 1 : 0)));

    case 'number': {
      if (!Number.isFinite(value)) {
        throw unsupported(path, `${value} can not be stored`);
      }

      const bytes = new Uint8Array(8);
      new DataView(bytes.buffer).setFloat64(0, value, true);
      return node(Type.Float64, leaf(Tag.Value, bytes));
    }

    case 'string':
      return node(Type.Utf8String, leaf(Tag.Value, text(value, path)));
  }

  if (value === null) {
    return node(Type.Null);
  }

  if (value instanceof Uint8Array) {
    return node(Type.Blob, leaf(Tag.Value, new Uint8Array(value)));
  }

  if (Array.isArray(value)) {
    // Array.from turns the holes of a sparse array into undefined, which is refused below
    const items = Array.from(value, (item: unknown, index) =>
      holder(Tag.Item, Empty, item, `${path}[${index}]`, depth + 1, maxDepth),
    );
    return node(Type.Array, ...items);
  }

  if (isPlainObject(value)) {
    return node(Type.Object, ...members(value, path, depth + 1, maxDepth));
  }

  const kind = typeof value === 'object' ? `an instance of ${value.constructor?.name ?? 'a class'}` : typeof value;
  throw unsupported(path, `${kind} can not be stored`);
}

function leaf(tag: number, data: Uint8Array): Element {
  return new Element({ data, metadata: Uint8Array.of(tag) });
}

function text(value: string, path: string): Uint8Array {
  // TextEncoder would silently replace a lone surrogate
  if (!value.isWellFormed()) {
    throw unsupported(path, 'the text is not well-formed Unicode');
  }

  return utf8Encoder.encode(value);
}

function isPlainObject(value: unknown): value is object {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  // An object of another realm (e.g. node:vm) has another Object.prototype, but that has no prototype either
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}

function signatureBytes(signature: string = GeneralSignature): Uint8Array {
  if (!/^[\0-\x7f]{1,15}$/.test(signature)) {
    throw new RangeError(`A signature is 1 to ${MaxSignatureLength} ASCII characters.`);
  }

  if (/^PRMT:(GEN|CFG)2-LE$/.test(signature)) {
    throw new RangeError(`"${signature}" is the signature of version 2, only version 1 is supported.`);
  }

  return utf8Encoder.encode(signature);
}

function unsupported(path: string, message: string): PromptuariumError {
  return new PromptuariumError('UNSUPPORTED_VALUE', `${path}: ${message}.`);
}

// ---------------------------------------------------------------- reading

// The paths are the ones of pedit and pcfg: "/0/2" is the third child of the first child of the root

function readObject(parent: Element, first: number, path: string, depth: number, maxDepth: number): DeserializedObject {
  const result: DeserializedObject = {};

  for (const [child, childPath] of content(parent, first, path, Tag.Name)) {
    const value = readHolder(child, childPath, depth, maxDepth);

    // Not an assignment: that would call the setter of "__proto__". Of repeated names the last one wins
    Object.defineProperty(result, readText(child.data, childPath), {
      value,
      configurable: true,
      enumerable: true,
      writable: true,
    });
  }

  return result;
}

function readHolder(node: Element, path: string, depth: number, maxDepth: number): DeserializedValue {
  if (depth > maxDepth) {
    throw new PromptuariumError('LIMIT_EXCEEDED', `${path}: nested deeper than ${maxDepth} levels.`);
  }

  const typeNode = node.children[0];

  if (!typeNode || tagOf(typeNode) !== Tag.Type) {
    throw invalid(path, 'the first child is not a TYPE node');
  }

  if (typeNode.data.length !== 1 || typeNode.children.length > 0) {
    throw invalid(`${path}/0`, 'a TYPE node is one type code, without children');
  }

  const type = typeNode.data[0] as number;

  switch (type) {
    case Type.Object:
      return readObject(node, 1, path, depth + 1, maxDepth);

    case Type.Array:
      return content(node, 1, path, Tag.Item).map(([item, itemPath]) => {
        if (item.data.length > 0) {
          throw invalid(itemPath, 'the ITEM node has data');
        }

        return readHolder(item, itemPath, depth + 1, maxDepth);
      });

    case Type.Null:
      content(node, 1, path, null);
      return null;

    case Type.Boolean:
    case Type.Float64:
    case Type.Utf8String:
    case Type.Blob:
      return readScalar(node, path, type);

    default:
      throw invalid(
        `${path}/0`,
        `the type code 0x${type.toString(16).toUpperCase().padStart(2, '0')} is not of version 1`,
      );
  }
}

function readScalar(node: Element, path: string, type: number): DeserializedValue {
  const values = content(node, 1, path, Tag.Value);
  const [first] = values;

  if (!first || values.length > 1) {
    throw invalid(path, `there are ${values.length} VALUE nodes, not one`);
  }

  const [{ data, children }, valuePath] = first;

  if (children.length > 0) {
    throw invalid(valuePath, 'the VALUE node has children');
  }

  switch (type) {
    case Type.Boolean:
      if (data.length !== 1 || (data[0] as number) > 1) {
        throw invalid(valuePath, 'the BOOLEAN value is not 00 or 01');
      }

      return data[0] === 1;

    case Type.Float64: {
      if (data.length !== 8) {
        throw invalid(valuePath, `the FLOAT64 value has ${data.length} bytes, not 8`);
      }

      const number = new DataView(data.buffer, data.byteOffset, 8).getFloat64(0, true);

      if (!Number.isFinite(number)) {
        throw invalid(valuePath, `the FLOAT64 value is ${number}, which version 1 does not allow`);
      }

      return number;
    }

    case Type.Utf8String:
      return readText(data, valuePath);

    default:
      return new Uint8Array(data);
  }
}

/** The children from `first` that have the expected tag, with their paths; comments are checked and left out. */
function content(parent: Element, first: number, path: string, expected: number | null): [Element, string][] {
  const result: [Element, string][] = [];

  for (let index = first; index < parent.children.length; index++) {
    const child = parent.children[index] as Element;
    const childPath = `${path}/${index}`;
    const tag = tagOf(child);

    if (tag === Tag.Comment) {
      if (child.children.length > 0) {
        throw invalid(childPath, 'the COMMENT node has children');
      }

      readText(child.data, childPath);
    } else if (tag === expected && tag !== null) {
      result.push([child, childPath]);
    } else {
      throw invalid(childPath, 'a node with this metadata can not be here');
    }
  }

  return result;
}

function tagOf(node: Element): number | null {
  return node.metadata.length === 1 ? (node.metadata[0] as number) : null;
}

function readText(data: Uint8Array, path: string): string {
  try {
    return utf8Decoder.decode(data);
  } catch {
    throw invalid(path, 'the text is not valid UTF-8');
  }
}

function invalid(path: string, message: string): PromptuariumError {
  return new PromptuariumError('INVALID_FORMAT', `${path}: ${message}.`);
}
