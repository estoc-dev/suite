import { cdeEncodeOptions, encode, Tag } from "cbor2";
import { CborMap, type CborValue } from "./cbor.ts";
import { linkTag } from "./decoded-object.ts";
import { digestOf, linkOf } from "./link.ts";
import { describeProblems, type Problem } from "./problem.ts";
import type { ClosureSource } from "./tagged-object.ts";
import { BareLink, hasLoneSurrogate, isInteger, isMap, Reference, type Value, type ValueMap } from "./value.ts";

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
  if (value instanceof BareLink) return new Tag(linkTag, digestOf(value.link));
  if (typeof value === "object" && value !== null && isMap(value)) return cborMapOf(value);
  throw new Error("not a value of the object format");
}

export function cborMapOf(map: ValueMap): Map<string, unknown> {
  return new Map(Object.entries(map).map(([key, value]) => [stringOf(key), cborValueOf(value)]));
}

export class UnreadableData extends Error {
  readonly problem: Problem;

  constructor(problem: Problem, options?: ErrorOptions) {
    super(describeProblems([problem]), options);
    this.problem = problem;
  }
}

function dataValueOf(value: CborValue, closureSource: ClosureSource, path: Problem["path"]): Value {
  if (Array.isArray(value))
    return value.map((item, index) => dataValueOf(item, closureSource, [...path, String(index)]));
  if (value instanceof CborMap) return dataMapOf(value, closureSource, path);
  try {
    return singleValueOf(value, closureSource);
  } catch (cause) {
    throw new UnreadableData({ path, message: cause instanceof Error ? cause.message : String(cause) }, { cause });
  }
}

function singleValueOf(value: CborValue, closureSource: ClosureSource): Value {
  if (typeof value === "boolean" || typeof value === "string" || value instanceof Uint8Array) return value;
  if (typeof value === "number" || typeof value === "bigint") return integerOf(value);
  if (value instanceof Tag && value.tag === linkTag) return new Reference(linkOf(value.contents), closureSource);
  if (value instanceof Tag) throw new Error("the fields of an object hold no tag but that of a link");
  throw new Error("not a value of the fields of an object");
}

/** why: a link read of the data of an object is read of what the object reads, so that data written again holds what it held. */
export function dataMapOf(map: CborMap, closureSource: ClosureSource, path: Problem["path"] = []): ValueMap {
  return Object.fromEntries(
    map.entries.map(([key, value]) => {
      if (typeof key !== "string") throw new UnreadableData({ path, message: "the keys of a map are strings" });
      return [key, dataValueOf(value, closureSource, [...path, key])];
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
