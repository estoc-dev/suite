import { tryDecodeObject } from "./decoded-object.ts";
import { type Blob, isLink, type Link } from "./link.ts";
import { AbsentBlob, joinedReader, noBlobs, type Reader } from "./reader.ts";
import { blobOfScope, refusalOfObjectBytes, TaggedObject, taggedBlobAt } from "./tagged-object.ts";

/**
 * - why: CBOR marks a link with a tag, so in memory it is a value of its own, and a string or bytes
 *   are what they are whatever they hold.
 * - why: apart from `Reference`, as encoding needs the link alone, while a field also has the blob it links to where
 *   that is at hand, and the reader that its target is read of.
 */
export class BareLink {
  readonly link: Link<unknown>;

  constructor(link: Link<unknown>) {
    if (!isLink(link)) throw new Error("a link is sha256: and 64 lowercase hex digits");
    this.link = link;
  }
}

let readerOf: (reference: Reference<unknown>) => Reader;
let heldBlobOf: (reference: Reference<unknown>) => Blob | undefined;
let referenceHoldingEither: <T>(reference: Reference<T>, sameReference: Reference<T>) => Reference<T>;

export class Reference<T> extends BareLink {
  declare readonly link: Link<T>;
  readonly #reader: Reader;
  #heldBlob: Blob | undefined;

  constructor(link: Link<T>, reader: Reader = noBlobs) {
    super(link);
    this.#reader = reader;
  }

  static fromBlob<T>(blob: Blob & { readonly link: Link<T> }): Reference<T> {
    if (!(blob instanceof TaggedObject) && tryDecodeObject(blob) !== undefined) throw refusalOfObjectBytes(blob);
    const reference = new Reference(blob.link);
    reference.#heldBlob = blob;
    return reference;
  }

  async read(scope: Reader = noBlobs): Promise<Blob> {
    const blob =
      this.#heldBlob ?? (await taggedBlobAt(this.#reader, this.link)) ?? (await blobOfScope(scope, this.link));
    if (blob === undefined) throw new AbsentBlob(this.link);
    return blob;
  }

  static {
    readerOf = (reference) => reference.#reader;
    heldBlobOf = (reference) => reference.#heldBlob;
    referenceHoldingEither = (reference, sameReference) => {
      const either = new Reference(reference.link, joinedReader(reference.#reader, sameReference.#reader));
      either.#heldBlob = reference.#heldBlob ?? sameReference.#heldBlob;
      return either;
    };
  }
}

export class ObjectValue {
  readonly type: Link<unknown>;
  readonly data: ValueMap;

  constructor(type: Link<unknown>, data: ValueMap) {
    this.type = type;
    this.data = data;
  }
}

export interface ValueMap {
  readonly [key: string]: Value;
}

export type Value = boolean | number | string | Uint8Array | readonly Value[] | ValueMap | BareLink;

export function isMap(value: object): value is ValueMap {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function isValueList(value: Value): value is readonly Value[] {
  return Array.isArray(value);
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

const loneSurrogate = /\p{Surrogate}/u;

export function hasLoneSurrogate(text: string): boolean {
  return loneSurrogate.test(text);
}

function* collectLinks(value: Value): Generator<BareLink> {
  if (value instanceof BareLink) yield value;
  else if (Array.isArray(value)) for (const item of value) yield* collectLinks(item);
  else if (typeof value === "object" && !(value instanceof Uint8Array) && isMap(value))
    for (const member of Object.values(value)) yield* collectLinks(member);
}

export function* linksIn(value: Value): Generator<Link<unknown>> {
  for (const { link } of collectLinks(value)) yield link;
}

export function* collectReaders(value: Value): Generator<Reader> {
  for (const link of collectLinks(value)) if (link instanceof Reference) yield readerOf(link);
}

export function* collectHeldBlobs(value: Value): Generator<Blob> {
  for (const link of collectLinks(value)) {
    const blob = link instanceof Reference ? heldBlobOf(link) : undefined;
    if (blob !== undefined) yield blob;
  }
}

/**
 * why: items that encode to the same bytes are one member of a set, so the member holds the blob that either holds
 * at hand, and reads what either reads. Only a link is merged, as the set of a schema holds no array or map.
 */
export function mergeItems(item: Value, sameItem: Value): Value {
  return item instanceof Reference && sameItem instanceof Reference ? referenceHoldingEither(item, sameItem) : item;
}
