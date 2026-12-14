import { bytesToHex } from "@noble/hashes/utils.js";
import { cdeEncodeOptions, decode, encode, type MtAiValue, SequenceEvents, Tag } from "cbor2";
import { digestOf, isLink, type Link } from "./link.ts";

// why: "eof?" in ASCII, so that the bytes of every object this package writes start with the name of the format.
const objectTag = 0x656f663f;
// why: "eof!" in ASCII, and not the tag IANA registers for a SHA-256 hash, since a link says more than a
// hash does: the blob it links to belongs to the closure.
const linkTag = 0x656f6621;

declare const marksLink: unique symbol;

class UntypedLinkValue {
  // why: keeps a map with a `link` member from passing as a link where the types are checked.
  declare readonly [marksLink]: true;
  readonly link: Link<unknown>;

  constructor(link: Link<unknown>) {
    if (!isLink(link)) throw new Error("a link is sha256: and 64 lowercase hex digits");
    this.link = link;
  }
}

/**
 * - why: CBOR marks a link with a tag, so in memory it is a value of its own, and a string or bytes
 *   are what they are whatever they hold.
 * - why: `T` is kept out of the class, which TypeScript would resolve when it checks that data
 *   holding the link is data of the format: two schemas whose objects link to each other would then
 *   refer to themselves.
 */
export type LinkValue<T> = UntypedLinkValue & { readonly link: Link<T> };

export const LinkValue = UntypedLinkValue as new <T>(link: Link<T>) => LinkValue<T>;

export class ObjectValue {
  readonly descriptor: Link<unknown>;
  readonly data: ValueMap;

  constructor(descriptor: Link<unknown>, data: ValueMap) {
    this.descriptor = descriptor;
    this.data = data;
  }
}

export interface ValueMap {
  readonly [key: string]: Value;
}

export type Value = boolean | number | string | Uint8Array | readonly Value[] | ValueMap | UntypedLinkValue;

function isMap(value: object): value is ValueMap {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function isValueMap(value: Value): value is ValueMap {
  return typeof value === "object" && isMap(value);
}

/** why: a map holds a member under a name of its own alone, and not what every object inherits, such as `constructor`. */
export function memberOf<T>(map: { readonly [name: string]: T }, name: string): T | undefined {
  return Object.hasOwn(map, name) ? map[name] : undefined;
}

/**
 * why: the bound is that of this implementation, and not one the format sets: an integer is held in
 * a number, and beyond 2^53 - 1 either way a number does not tell an integer from the one next to it.
 */
export function isInteger(value: unknown): boolean {
  return Number.isSafeInteger(value);
}

function integerOf(value: number | bigint): number {
  if (typeof value !== "number" || !isInteger(value))
    throw new Error("a number is an integer of magnitude up to 2^53 - 1");
  // why: an integer has no sign at zero, and cbor2 writes -0 as a float.
  return Object.is(value, -0) ? 0 : value;
}

const loneSurrogate = /\p{Surrogate}/u;

export function hasLoneSurrogate(text: string): boolean {
  return loneSurrogate.test(text);
}

function stringOf(value: string): string {
  if (hasLoneSurrogate(value)) throw new Error("a string holds no lone surrogate");
  return value;
}

// why: cbor2 writes a Node Buffer as a map of its JSON, and reads the byte strings of a Buffer as Buffers.
function plainBytesOf(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength);
}

function cborValueOf(value: Value): unknown {
  if (typeof value === "boolean") return value;
  if (value instanceof Uint8Array) return plainBytesOf(value);
  if (typeof value === "number" || typeof value === "bigint") return integerOf(value);
  if (typeof value === "string") return stringOf(value);
  if (Array.isArray(value)) return Array.from(value, cborValueOf);
  if (value instanceof LinkValue) return new Tag(linkTag, digestOf(value.link));
  if (typeof value === "object" && value !== null && isMap(value)) return cborMapOf(value);
  throw new Error("not a value of the object format");
}

function cborMapOf(map: ValueMap): Map<string, unknown> {
  return new Map(Object.entries(map).map(([key, value]) => [stringOf(key), cborValueOf(value)]));
}

function linkOf(digest: unknown): Link<unknown> {
  if (!(digest instanceof Uint8Array) || digest.length !== 32) throw new Error("a link is the 32 bytes of a SHA-256");
  return `sha256:${bytesToHex(digest)}` as const;
}

function dataValueOf(value: unknown): Value {
  if (typeof value === "boolean" || typeof value === "string" || value instanceof Uint8Array) return value;
  if (typeof value === "number" || typeof value === "bigint") return integerOf(value);
  if (Array.isArray(value)) return value.map(dataValueOf);
  if (value instanceof Map) return dataMapOf(value);
  if (value instanceof Tag && value.tag === linkTag) return new LinkValue(linkOf(value.contents));
  if (value instanceof Tag) throw new Error("the fields of an object hold no tag but that of a link");
  throw new Error("not a value of the fields of an object");
}

function dataMapOf(map: Map<unknown, unknown>): ValueMap {
  return Object.fromEntries(
    Array.from(map, ([key, value]) => {
      if (typeof key !== "string") throw new Error("the keys of a map are strings");
      return [key, dataValueOf(value)];
    }),
  );
}

function bytesOf(cbor: unknown): Uint8Array<ArrayBuffer> {
  return encode(cbor, cdeEncodeOptions) as Uint8Array<ArrayBuffer>;
}

const byteStringType = 2;
const textStringType = 3;
const arrayType = 4;
const mapType = 5;
const tagType = 6;
const simpleOrFloatType = 7;
const indefiniteLength = 31;

/**
 * why: the data of an object nests in so many arrays, maps and tags at most, so that whether bytes are an
 * object, and which links they hold, turn on the bytes alone and not on the stack left to read them.
 */
export const nestingLimit = 256;

export class NotAnObject extends Error {
  override readonly name = "NotAnObject";
}

function isBreak([type, info]: MtAiValue): boolean {
  return type === simpleOrFloatType && info === indefiniteLength;
}

function endOf([type, info, , offset, length]: MtAiValue): number {
  const headLength = info < 24 || info === indefiniteLength ? 1 : 1 + 2 ** (info - 24);
  const isDefiniteString = (type === byteStringType || type === textStringType) && info !== indefiniteLength;
  return offset + headLength + (isDefiniteString ? Number(length) : 0);
}

function joined(chunks: readonly Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(chunks.reduce((length, chunk) => length + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

/**
 * why: the bytes are read as events in their order, and not decoded to values, as two keys of a map that
 * CBOR tells apart, such as 1 and 1.0, are one key of a JavaScript map, whose links would be lost.
 */
class ObjectReader {
  readonly #events: SequenceEvents;
  #end = 0;

  constructor(bytes: Uint8Array) {
    // why: no depth is set for cbor2, as `nestingLimit` stops the reading before cbor2 nests further.
    this.#events = new SequenceEvents(bytes, { maxDepth: Number.POSITIVE_INFINITY });
  }

  get end(): number {
    return this.#end;
  }

  next(): MtAiValue {
    const event = this.#events.read();
    if (event === undefined) throw new Error("the bytes end inside an item");
    this.#end = endOf(event);
    return event;
  }

  isTag(tag: number): boolean {
    const [type, , value] = this.next();
    return type === tagType && value === tag;
  }

  linkAfterTag(): Link<unknown> {
    const [type, info, value] = this.next();
    if (type !== byteStringType) throw new Error("a link is the 32 bytes of a SHA-256");
    if (info !== indefiniteLength) return linkOf(value);
    const chunks: Uint8Array[] = [];
    for (let event = this.next(); !isBreak(event); event = this.next()) chunks.push(event[2] as Uint8Array);
    return linkOf(joined(chunks));
  }

  linksInItem(): Link<unknown>[] {
    const links: Link<unknown>[] = [];
    // why: kept in an array and not on the call stack, so that how deep the data nests is bounded by `nestingLimit` alone.
    const itemsLeft: number[] = [];
    for (let left: number | undefined = 1; left !== undefined; left = itemsLeft.pop()) {
      if (left === 0) continue;
      const event = this.next();
      const [type, info, value] = event;
      if (isBreak(event)) {
        if (left !== Number.POSITIVE_INFINITY) throw new Error("a break ends an item of indefinite length alone");
        continue;
      }
      itemsLeft.push(left - 1);
      if (type === tagType && value === linkTag) links.push(this.linkAfterTag());
      else if (type === tagType) itemsLeft.push(1);
      else if (type === arrayType) itemsLeft.push(Number(value));
      else if (type === mapType) itemsLeft.push(2 * Number(value));
      else if (info === indefiniteLength) itemsLeft.push(Number.POSITIVE_INFINITY);
      if (itemsLeft.length - 1 > nestingLimit)
        throw new Error(`the data of an object nests at most ${nestingLimit} deep`);
    }
    return links;
  }
}

interface ObjectAtStart {
  readonly descriptor: Link<unknown>;
  readonly links: readonly Link<unknown>[];
  readonly length: number;
}

function objectAtStartOf(bytes: Uint8Array): ObjectAtStart {
  try {
    const reader = new ObjectReader(bytes);
    if (!reader.isTag(objectTag)) throw new Error("a blob of the object format is an object");
    const [type, info, count] = reader.next();
    const isIndefinite = info === indefiniteLength;
    if (type !== arrayType || (!isIndefinite && count !== 2))
      throw new Error("an object is its descriptor and its data");
    if (!reader.isTag(linkTag)) throw new Error("an object names its descriptor by link");
    const descriptor = reader.linkAfterTag();
    const links = [descriptor, ...reader.linksInItem()];
    if (isIndefinite && !isBreak(reader.next())) throw new Error("an object is its descriptor and its data");
    return { descriptor, links, length: reader.end };
  } catch (cause) {
    throw new NotAnObject("the bytes are not an object", { cause });
  }
}

function isSame(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, at) => byte === b[at]);
}

/**
 * why: bytes that are anything but what is written for the fields they read as, in deterministic CBOR
 * ([RFC 8949 section 4.2.1](https://www.rfc-editor.org/rfc/rfc8949#section-4.2.1)), are refused,
 * not normalized, so that fields have one encoding and an object one link.
 */
function refuseUnlessWritten(bytes: Uint8Array, written: Uint8Array): void {
  if (!isSame(written, bytes)) throw new Error("not in the deterministic encoding of RFC 8949");
}

let fieldsOfDecoded: (object: DecodedObject) => ValueMap;

/**
 * why: the data is held to deterministic CBOR only once it is read as fields. Until a schema reads it,
 * any CBOR value is read for its links alone, and a link names the bytes whatever value they encode.
 */
export class DecodedObject {
  readonly descriptor: Link<unknown>;
  readonly links: readonly Link<unknown>[];
  readonly #bytes: Uint8Array<ArrayBuffer>;
  #fields: ValueMap | undefined;

  constructor(bytes: Uint8Array) {
    const object = objectAtStartOf(bytes);
    if (object.length !== bytes.length) throw new NotAnObject("a blob of the object format is one object");
    this.descriptor = object.descriptor;
    this.links = object.links;
    this.#bytes = plainBytesOf(bytes);
  }

  static {
    fieldsOfDecoded = (object) => {
      object.#fields ??= object.#readFields();
      return object.#fields;
    };
  }

  #readFields(): ValueMap {
    // why: the constructor has read the bytes as the tag of an object, around its descriptor and its data.
    const { contents } = decode<Tag>(this.#bytes, { preferMap: true, ignoreGlobalTags: true });
    const [, data] = contents as [unknown, unknown];
    if (!(data instanceof Map)) throw new Error("the data of an object read by a schema is a map of its fields");
    const fields = dataMapOf(data);
    refuseUnlessWritten(this.#bytes, objectFormat.encode(new ObjectValue(this.descriptor, fields)));
    return fields;
  }
}

/** why: given to the objects of this package and not exported from it, so that fields are read by a schema alone. */
export function fieldsIn(object: DecodedObject): ValueMap {
  return fieldsOfDecoded(object);
}

export function encodeValue(value: Value): Uint8Array<ArrayBuffer> {
  return bytesOf(cborValueOf(value));
}

export function* linksIn(value: Value): Generator<Link<unknown>> {
  if (value instanceof LinkValue) yield value.link;
  else if (Array.isArray(value)) for (const item of value) yield* linksIn(item);
  else if (typeof value === "object" && !(value instanceof Uint8Array) && isMap(value))
    for (const member of Object.values(value)) yield* linksIn(member);
}

export const objectFormat = {
  encode(object: ObjectValue): Uint8Array<ArrayBuffer> {
    return bytesOf(new Tag(objectTag, [cborValueOf(new LinkValue(object.descriptor)), cborMapOf(object.data)]));
  },
  decode(bytes: Uint8Array): DecodedObject {
    return new DecodedObject(bytes);
  },
  lengthOfObjectAtStart(bytes: Uint8Array): number {
    return objectAtStartOf(bytes).length;
  },
};
