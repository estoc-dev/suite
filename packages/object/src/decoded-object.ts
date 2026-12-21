import { Tag } from "cbor2";
import { bytesReadFor, CborMap, CborSequence, type CborValue, startsWithTag } from "./cbor.ts";
import { Blob, type Link, linkOf } from "./link.ts";

// why: "eof?" in ASCII, so that the bytes of every object this package writes start with the name of the format.
export const objectTag = 0x656f663f;
// why: "eof!" in ASCII, and not the tag IANA registers for a SHA-256 hash, since a link says more than a
// hash does: the blob it links to belongs to the closure.
export const linkTag = 0x656f6621;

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

function parseTypeAndData({ contents }: Tag): { type: Link<unknown>; data: CborValue } {
  if (!Array.isArray(contents) || contents.length !== 2 || !isLinkTag(contents[0]))
    throw new Error("an object is an array of two, the link that is its type and its data");
  return { type: linkOf(contents[0].contents), data: contents[1] };
}

interface ParsedObject {
  readonly bytes: Uint8Array;
  readonly type: Link<unknown>;
  readonly links: readonly Link<unknown>[];
  readonly data: CborValue;
}

function parseObject(item: CborValue): ParsedObject {
  const tag = parseObjectTag(item);
  return { bytes: bytesReadFor(tag), ...parseTypeAndData(tag), links: [...parseLinks(tag)] };
}

/** why: not exported from this package, so that the data of an object is read as fields by its schema alone. */
export let dataOfObject: (object: DecodedObject) => CborValue;

/**
 * why: the data is held to deterministic CBOR only once it is read as fields. Until a schema reads it,
 * the data, whatever CBOR item it is, is read for its links alone, and a link names the bytes whatever item they encode.
 */
export class DecodedObject extends Blob {
  readonly type: Link<unknown>;
  /**
   * why: every link in the bytes is given, not only those in fields, as a store keeps the closure of an object
   * by them also when it cannot read the data as fields.
   */
  readonly links: readonly Link<unknown>[];
  readonly #data: CborValue;

  /** must: a CBOR item given here is one that `CborSequence` read, so that each map in it is a `CborMap`. */
  constructor(source: Blob | CborValue) {
    const parsedObject: ParsedObject =
      source instanceof DecodedObject
        ? { bytes: source.bytes, type: source.type, links: source.links, data: source.#data }
        : parseObject(source instanceof Blob ? new CborSequence(source.bytes).onlyItem : source);
    super(parsedObject.bytes);
    this.type = parsedObject.type;
    this.links = parsedObject.links;
    this.#data = parsedObject.data;
  }

  static {
    dataOfObject = (object) => object.#data;
  }
}

export const hasObjectTag = (blob: Blob): boolean => startsWithTag(blob.bytes, objectTag);

export function tryDecodeObject(blob: Blob): DecodedObject | undefined {
  if (blob instanceof DecodedObject) return blob;
  try {
    return new DecodedObject(blob);
  } catch {
    return undefined;
  }
}
