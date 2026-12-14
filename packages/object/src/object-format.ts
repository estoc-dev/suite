import { Tag } from "cbor2";
import { bytesReadFor, type CborItem, CborMap, type CborValue, cborSequenceIn, valueIn } from "./cbor.ts";
import type { Link } from "./link.ts";
import { LinkValue, ObjectValue, type ValueMap } from "./value.ts";
import { bytesOf, cborMapOf, cborValueOf, dataMapOf, linkOf, linkTag, objectTag } from "./value-encoding.ts";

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

function isLinkTag(value: CborValue): value is Tag {
  return value instanceof Tag && value.tag === linkTag;
}

function* linksInCbor(value: CborValue): Generator<Link<unknown> | undefined> {
  if (isLinkTag(value)) {
    const { contents } = value;
    yield contents instanceof Uint8Array && contents.length === 32 ? linkOf(contents) : undefined;
  } else if (value instanceof Tag) yield* linksInCbor(value.contents as CborValue);
  else if (Array.isArray(value)) for (const item of value) yield* linksInCbor(item);
  else if (value instanceof CborMap)
    for (const [key, member] of value.entries) {
      yield* linksInCbor(key);
      yield* linksInCbor(member);
    }
}

interface ObjectInCbor {
  readonly bytes: Uint8Array;
  readonly descriptor: Link<unknown>;
  readonly links: readonly Link<unknown>[];
  readonly data: CborValue;
}

function objectIn(value: CborValue): ObjectInCbor | undefined {
  if (!(value instanceof Tag) || value.tag !== objectTag) return undefined;
  const { contents } = value;
  if (!Array.isArray(contents) || contents.length !== 2 || !isLinkTag(contents[0])) return undefined;
  const links = [...linksInCbor(contents)];
  const [descriptor] = links;
  if (descriptor === undefined || !links.every((link) => link !== undefined)) return undefined;
  return { bytes: bytesReadFor(value), descriptor, links, data: contents[1] };
}

let fieldsOfDecoded: (object: DecodedObject) => ValueMap;

/**
 * why: the data is held to deterministic CBOR only once it is read as fields. Until a schema reads it,
 * the data, whatever CBOR item it is, is read for its links alone, and a link names the bytes whatever item they encode.
 */
export class DecodedObject {
  readonly bytes: Uint8Array;
  readonly descriptor: Link<unknown>;
  readonly links: readonly Link<unknown>[];
  readonly #data: CborValue;
  #fields: ValueMap | undefined;

  constructor(object: ObjectInCbor) {
    this.bytes = object.bytes;
    this.descriptor = object.descriptor;
    this.links = object.links;
    this.#data = object.data;
  }

  static {
    fieldsOfDecoded = (object) => {
      object.#fields ??= object.#readFields();
      return object.#fields;
    };
  }

  #readFields(): ValueMap {
    if (!(this.#data instanceof CborMap))
      throw new Error("the data of an object read by a schema is a map of its fields");
    const fields = dataMapOf(this.#data);
    refuseUnlessWritten(this.bytes, objectFormat.encode(new ObjectValue(this.descriptor, fields)));
    return fields;
  }
}

/** why: given to the objects of this package and not exported from it, so that fields are read by a schema alone. */
export function fieldsIn(object: DecodedObject): ValueMap {
  return fieldsOfDecoded(object);
}

export function decodedObjectIn(item: CborItem): DecodedObject | undefined {
  const object = objectIn(valueIn(item));
  return object === undefined ? undefined : new DecodedObject(object);
}

function decodedObjectOf(bytes: Uint8Array): DecodedObject | undefined {
  const sequence = cborSequenceIn(bytes);
  const item = sequence?.length === 1 ? sequence[0] : undefined;
  return item === undefined ? undefined : decodedObjectIn(item);
}

export const objectFormat = {
  encode(object: ObjectValue): Uint8Array<ArrayBuffer> {
    const bytes = bytesOf(new Tag(objectTag, [cborValueOf(new LinkValue(object.descriptor)), cborMapOf(object.data)]));
    // why: what is written is read back rather than measured as it is written, so that one reading decides what an object is.
    if (decodedObjectOf(bytes) === undefined) throw new Error("the object nests too deep to be read");
    return bytes;
  },
  decode(bytes: Uint8Array): DecodedObject | undefined {
    return decodedObjectOf(bytes);
  },
};
