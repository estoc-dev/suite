import { tryDecodeObject } from "./decoded-object.ts";
import { type Blob, isLink, type Link } from "./link.ts";
import type { Reader } from "./reader.ts";
import { LinkedBlobs, refusalOfObjectBytes, TaggedObject } from "./tagged-object.ts";

/**
 * - why: CBOR marks a link with a tag, so in memory it is a value of its own, and a string or bytes
 *   are what they are whatever they hold.
 * - why: apart from `Reference`, as encoding needs the link alone, while a field also has the reader that its
 *   target is read of.
 */
export class BareLink {
  readonly link: Link<unknown>;

  constructor(link: Link<unknown>) {
    if (!isLink(link)) throw new Error("a link is sha256: and 64 lowercase hex digits");
    this.link = link;
  }
}

let linkedBlobsOf: (reference: Reference<unknown>) => LinkedBlobs;

export class Reference<T> extends BareLink {
  declare readonly link: Link<T>;
  readonly #linkedBlobs: LinkedBlobs;

  constructor(link: Link<T>, reader: Reader | LinkedBlobs) {
    super(link);
    this.#linkedBlobs = reader instanceof LinkedBlobs ? reader : new LinkedBlobs([], [reader]);
  }

  static fromBlob<T>(blob: Blob & { readonly link: Link<T> }): Reference<T> {
    if (!(blob instanceof TaggedObject) && tryDecodeObject(blob) !== undefined) throw refusalOfObjectBytes(blob);
    return new Reference(blob.link, LinkedBlobs.holding(blob));
  }

  read(): Promise<Blob> {
    return this.#linkedBlobs.read(this.link);
  }

  static {
    linkedBlobsOf = (reference) => reference.#linkedBlobs;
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

export function* collectLinkedBlobs(value: Value): Generator<LinkedBlobs> {
  for (const link of collectLinks(value)) if (link instanceof Reference) yield linkedBlobsOf(link);
}

/**
 * why: items that encode to the same bytes are one member of a set, and each may read blobs that the others
 * do not, so the member reads those of them all. Only a link is merged, as the set of a schema holds no
 * array or map.
 */
export function mergeLinkedBlobs(item: Value, sameItem: Value): Value {
  return item instanceof Reference && sameItem instanceof Reference
    ? new Reference(item.link, LinkedBlobs.joined([linkedBlobsOf(item), linkedBlobsOf(sameItem)]))
    : item;
}
