import { bytesToHex } from "@noble/hashes/utils.js";
import { decode, encode, rfc8949EncodeOptions, type TagDecoder, Tagged } from "cborg";
import { digestOf, isLink, type Link } from "./link.ts";

// why: "eof?" in ASCII, so that the bytes of every object start with the name of the format.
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
  return value;
}

const loneSurrogate = /\p{Surrogate}/u;

export function hasLoneSurrogate(text: string): boolean {
  return loneSurrogate.test(text);
}

function stringOf(value: string): string {
  if (hasLoneSurrogate(value)) throw new Error("a string holds no lone surrogate");
  return value;
}

function cborValueOf(value: Value): unknown {
  if (typeof value === "boolean" || value instanceof Uint8Array) return value;
  if (typeof value === "number" || typeof value === "bigint") return integerOf(value);
  if (typeof value === "string") return stringOf(value);
  if (Array.isArray(value)) return Array.from(value, cborValueOf);
  if (value instanceof LinkValue) return new Tagged(linkTag, digestOf(value.link));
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
  if (value instanceof Tagged && value.tag === linkTag) return new LinkValue(linkOf(value.value));
  if (value instanceof Tagged) throw new Error("the fields of an object hold no tag but that of a link");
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

function* linksInCbor(value: unknown): Generator<Link<unknown>> {
  if (value instanceof Tagged && value.tag === linkTag) yield linkOf(value.value);
  else if (value instanceof Tagged) yield* linksInCbor(value.value);
  else if (Array.isArray(value)) for (const item of value) yield* linksInCbor(item);
  else if (value instanceof Map)
    for (const [key, member] of value) {
      yield* linksInCbor(key);
      yield* linksInCbor(member);
    }
}

function bytesOf(cbor: unknown): Uint8Array<ArrayBuffer> {
  const bytes = encode(cbor, rfc8949EncodeOptions);
  // why: in Node cborg gives some values as a Buffer, whose `slice` shares memory where that of bytes copies.
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

// why: cborg refuses a tag it is given no decoder for, and the data of an object may hold any tag.
const everyTag = new Proxy<{ [tag: number]: TagDecoder }>(
  {},
  { get: (_, tag) => (typeof tag === "string" ? Tagged.decoder(Number(tag)) : undefined) },
);

function cborOf(bytes: Uint8Array): unknown {
  return decode(bytes, { useMaps: true, tags: everyTag });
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

/**
 * why: the data is held to deterministic CBOR only once it is read as fields. Until a schema reads it,
 * any CBOR value is read for its links alone, and a link names the bytes whatever value they encode.
 */
export class DecodedObject {
  readonly descriptor: Link<unknown>;
  readonly links: readonly Link<unknown>[];
  readonly #bytes: Uint8Array;
  readonly #data: unknown;
  // why: kept, so that each read of the fields of a decoded object gives the same map.
  #fields: ValueMap | undefined;

  constructor(bytes: Uint8Array) {
    const object = cborOf(bytes);
    if (!(object instanceof Tagged) || object.tag !== objectTag)
      throw new Error("a blob of the object format is an object");
    const parts: unknown = object.value;
    if (!Array.isArray(parts) || parts.length !== 2) throw new Error("an object is its descriptor and its data");
    const [descriptor, data] = parts;
    if (!(descriptor instanceof Tagged) || descriptor.tag !== linkTag)
      throw new Error("an object names its descriptor by link");
    this.descriptor = linkOf(descriptor.value);
    this.links = [this.descriptor, ...linksInCbor(data)];
    this.#bytes = bytes;
    this.#data = data;
  }

  get fields(): ValueMap {
    if (this.#fields === undefined) {
      if (!(this.#data instanceof Map))
        throw new Error("the data of an object read by a schema is a map of its fields");
      const fields = dataMapOf(this.#data);
      refuseUnlessWritten(this.#bytes, objectFormat.encode(new ObjectValue(this.descriptor, fields)));
      this.#fields = fields;
    }
    return this.#fields;
  }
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
    return bytesOf(new Tagged(objectTag, [cborValueOf(new LinkValue(object.descriptor)), cborMapOf(object.data)]));
  },
  decode(bytes: Uint8Array): DecodedObject {
    return new DecodedObject(bytes);
  },
};
