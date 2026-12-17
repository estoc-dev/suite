import { bytesToHex } from "@noble/hashes/utils.js";
import { cdeEncodeOptions, encode, Tag } from "cbor2";
import { CborMap, type CborValue } from "./cbor.ts";
import { digestOf, type Link } from "./link.ts";
import { describeProblems, type Problem } from "./problem.ts";
import { hasLoneSurrogate, isInteger, isMap, LinkValue, type Value, type ValueMap } from "./value.ts";

// why: "eof?" in ASCII, so that the bytes of every object this package writes start with the name of the format.
export const objectTag = 0x656f663f;
// why: "eof!" in ASCII, and not the tag IANA registers for a SHA-256 hash, since a link says more than a
// hash does: the blob it links to belongs to the closure.
export const linkTag = 0x656f6621;

function integerOf(value: number | bigint): number {
  if (typeof value !== "number" || !isInteger(value))
    throw new Error("a number is an integer of magnitude up to 2^53 - 1");
  // why: an integer has no sign at zero, and cbor2 writes -0 as a float.
  return Object.is(value, -0) ? 0 : value;
}

function stringOf(value: string): string {
  if (hasLoneSurrogate(value)) throw new Error("a string holds no lone surrogate");
  return value;
}

// why: cbor2 writes a Node Buffer as a map of its JSON, and reads the byte strings of a Buffer as Buffers.
export function plainBytesOf(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}

export function cborValueOf(value: Value): unknown {
  if (typeof value === "boolean") return value;
  if (value instanceof Uint8Array) return plainBytesOf(value);
  if (typeof value === "number" || typeof value === "bigint") return integerOf(value);
  if (typeof value === "string") return stringOf(value);
  if (Array.isArray(value)) return Array.from(value, cborValueOf);
  if (value instanceof LinkValue) return new Tag(linkTag, digestOf(value.link));
  if (typeof value === "object" && value !== null && isMap(value)) return cborMapOf(value);
  throw new Error("not a value of the object format");
}

export function cborMapOf(map: ValueMap): Map<string, unknown> {
  return new Map(Object.entries(map).map(([key, value]) => [stringOf(key), cborValueOf(value)]));
}

export function linkOf(digest: unknown): Link<unknown> {
  if (!(digest instanceof Uint8Array) || digest.length !== 32) throw new Error("a link is the 32 bytes of a SHA-256");
  return `sha256:${bytesToHex(digest)}` as const;
}

export class UnreadableData extends Error {
  readonly problem: Problem;

  constructor(problem: Problem, options?: ErrorOptions) {
    super(describeProblems([problem]), options);
    this.problem = problem;
  }
}

function dataValueOf(value: CborValue, path: Problem["path"]): Value {
  if (Array.isArray(value)) return value.map((item, index) => dataValueOf(item, [...path, String(index)]));
  if (value instanceof CborMap) return dataMapOf(value, path);
  try {
    return singleValueOf(value);
  } catch (cause) {
    throw new UnreadableData({ path, message: cause instanceof Error ? cause.message : String(cause) }, { cause });
  }
}

function singleValueOf(value: CborValue): Value {
  if (typeof value === "boolean" || typeof value === "string" || value instanceof Uint8Array) return value;
  if (typeof value === "number" || typeof value === "bigint") return integerOf(value);
  if (value instanceof Tag && value.tag === linkTag) return new LinkValue(linkOf(value.contents));
  if (value instanceof Tag) throw new Error("the fields of an object hold no tag but that of a link");
  throw new Error("not a value of the fields of an object");
}

export function dataMapOf(map: CborMap, path: Problem["path"] = []): ValueMap {
  return Object.fromEntries(
    map.entries.map(([key, value]) => {
      if (typeof key !== "string") throw new UnreadableData({ path, message: "the keys of a map are strings" });
      return [key, dataValueOf(value, [...path, key])];
    }),
  );
}

export function bytesOf(cbor: unknown): Uint8Array<ArrayBuffer> {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: cbor2 encodes into an `ArrayBuffer` of its own, though its type admits a shared one.
  return encode(cbor, cdeEncodeOptions) as Uint8Array<ArrayBuffer>;
}

export function encodeValue(value: Value): Uint8Array<ArrayBuffer> {
  return bytesOf(cborValueOf(value));
}
