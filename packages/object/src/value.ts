import { tryDecodeObject } from "./decoded-object.ts";
import { type Blob, isLink, type Link } from "./link.ts";
import type { Reader } from "./reader.ts";
import { HeldBlobs, readTaggedBlob, refusalOfObjectBytes, TaggedObject } from "./tagged-object.ts";

/**
 * - why: CBOR marks a link with a tag, so in memory it is a value of its own, and a string or bytes
 *   are what they are whatever they hold.
 * - why: apart from `Reference`, as bytes are written of a link alone, and what writes an object of a schema
 *   is given the blob that each link leads to.
 */
export class BareLink {
  readonly link: Link<unknown>;

  constructor(link: Link<unknown>) {
    if (!isLink(link)) throw new Error("a link is sha256: and 64 lowercase hex digits");
    this.link = link;
  }
}

let readerOf: (reference: Reference<unknown>) => Reader;

export class Reference<T> extends BareLink {
  declare readonly link: Link<T>;
  readonly #reader: Reader;

  constructor(...source: [target: Blob & { readonly link: Link<T> }] | [link: Link<T>, reader: Reader]) {
    if (source.length === 1) {
      const [target] = source;
      if (!(target instanceof TaggedObject) && tryDecodeObject(target) !== undefined)
        throw refusalOfObjectBytes(target);
      super(target.link);
      this.#reader = new HeldBlobs([target]);
    } else {
      const [link, reader] = source;
      super(link);
      this.#reader = reader;
    }
  }

  read(): Promise<Blob> {
    return readTaggedBlob(this.#reader, this.link);
  }

  static {
    readerOf = (reference) => reference.#reader;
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

/** why: not exported from this package, so that what an object links to is read of the object. */
export function* collectReaders(value: Value): Generator<Reader> {
  for (const link of collectLinks(value)) if (link instanceof Reference) yield readerOf(link);
}

/**
 * why: items that encode to the same bytes are one member of a set, and each may read blobs that the others
 * do not, so the member reads those of them all. Only a link is merged, as the set of a schema holds no
 * array or map.
 */
export function mergeReaders(item: Value, sameItem: Value): Value {
  return item instanceof Reference && sameItem instanceof Reference
    ? new Reference(item.link, new HeldBlobs([], [readerOf(item), readerOf(sameItem)]))
    : item;
}
