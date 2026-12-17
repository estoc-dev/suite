import { Tag } from "cbor2";
import { bytesReadFor, CborMap, CborSequence, type CborValue } from "./cbor.ts";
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

function isLinkTag(value: CborValue): value is Tag & { readonly tag: typeof linkTag } {
  return value instanceof Tag && value.tag === linkTag;
}

function* parseLinks(value: CborValue): Generator<Link<unknown>> {
  if (isLinkTag(value)) yield linkOf(value.contents);
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: cbor2 gives the contents of a tag as unknown, which is a `CborValue` it decoded.
  else if (value instanceof Tag) yield* parseLinks(value.contents as CborValue);
  else if (Array.isArray(value)) for (const item of value) yield* parseLinks(item);
  else if (value instanceof CborMap)
    for (const [key, member] of value.entries) {
      yield* parseLinks(key);
      yield* parseLinks(member);
    }
}

function parseObjectTag(item: CborValue): Tag {
  if (!(item instanceof Tag) || item.tag !== objectTag)
    throw new Error("the CBOR item is not an object, as it is not under the tag of one");
  return item;
}

function parseDescriptorAndData({ contents }: Tag): { descriptor: Link<unknown>; data: CborValue } {
  if (!Array.isArray(contents) || contents.length !== 2 || !isLinkTag(contents[0]))
    throw new Error("an object is an array of two, the link to its descriptor and its data");
  return { descriptor: linkOf(contents[0].contents), data: contents[1] };
}

export let readFields: (object: DecodedObject) => ValueMap;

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

  constructor(item: CborValue) {
    const tag = parseObjectTag(item);
    const { descriptor, data } = parseDescriptorAndData(tag);
    this.bytes = bytesReadFor(tag);
    this.descriptor = descriptor;
    this.links = [...parseLinks(tag)];
    this.#data = data;
  }

  static {
    readFields = (object) => {
      object.#fields ??= object.#parseFields();
      return object.#fields;
    };
  }

  #parseFields(): ValueMap {
    if (!(this.#data instanceof CborMap))
      throw new Error("the data of an object read by a schema is a map of its fields");
    const fields = dataMapOf(this.#data);
    refuseUnlessWritten(this.bytes, objectFormat.encode(new ObjectValue(this.descriptor, fields)));
    return fields;
  }
}

function decodeObject(bytes: Uint8Array): DecodedObject {
  return new DecodedObject(new CborSequence(bytes).onlyItem);
}

export const objectFormat = {
  encode(object: ObjectValue): Uint8Array<ArrayBuffer> {
    const bytes = bytesOf(new Tag(objectTag, [cborValueOf(new LinkValue(object.descriptor)), cborMapOf(object.data)]));
    // why: what is written is read back rather than measured as it is written, so that one reading decides what an object is.
    try {
      decodeObject(bytes);
    } catch (cause) {
      throw new Error("the object nests too deep to be read", { cause });
    }
    return bytes;
  },
  decode(bytes: Uint8Array): DecodedObject {
    return decodeObject(bytes);
  },
};
