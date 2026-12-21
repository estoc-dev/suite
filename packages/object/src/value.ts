import { decodedObjectOf } from "./decoded-object.ts";
import { Blob, isLink, type Link } from "./link.ts";
import type { Reader } from "./reader.ts";
import { HeldBlobs, refusalOfObjectBytes, TaggedObject } from "./tagged-object.ts";

/**
 * - why: CBOR marks a link with a tag, so in memory it is a value of its own, and a string or bytes
 *   are what they are whatever they hold.
 * - why: apart from `LinkValue`, as bytes are written of a link alone, and what writes an object of a schema
 *   is given the blob that each link leads to.
 */
export class BareLink {
  readonly link: Link<unknown>;

  constructor(link: Link<unknown>) {
    if (!isLink(link)) throw new Error("a link is sha256: and 64 lowercase hex digits");
    this.link = link;
  }
}

let readersOf: (value: UntypedLinkValue) => readonly Reader[];

export class UntypedLinkValue extends BareLink {
  readonly #readers: readonly Reader[];

  constructor(...source: [blob: Blob] | [link: Link<unknown>, readers: readonly Reader[]]) {
    const [target, readers] = source;
    if (target instanceof Blob) {
      if (!(target instanceof TaggedObject) && decodedObjectOf(target) !== undefined)
        throw refusalOfObjectBytes(target);
      super(target.link);
      this.#readers = [new HeldBlobs([target])];
    } else {
      super(target);
      this.#readers = readers ?? [];
    }
  }

  static {
    readersOf = (value) => value.#readers;
  }
}

/**
 * why: `T` is kept out of the class, which TypeScript would resolve when it checks that data
 * holding the link is data of the format: two schemas whose objects link to each other would then
 * refer to themselves.
 */
export type LinkValue<T> = UntypedLinkValue & { readonly link: Link<T> };

// biome-ignore lint/nursery/noUnsafeTypeAssertion: the class takes no type parameter, so its constructor is given the one of `LinkValue<T>`, and only the blob that the link leads to.
export const LinkValue = UntypedLinkValue as new <T>(blob: Blob & { readonly link: Link<T> }) => LinkValue<T>;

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
  for (const link of collectLinks(value)) if (link instanceof UntypedLinkValue) yield* readersOf(link);
}

/**
 * why: items that encode to the same bytes are one member of a set, and each may read blobs that the others
 * do not, so the member reads those of them all. Only a link is merged, as the set of a schema holds no
 * array or map.
 */
export function mergeReaders(item: Value, sameItem: Value): Value {
  return item instanceof UntypedLinkValue && sameItem instanceof UntypedLinkValue
    ? new UntypedLinkValue(item.link, [...readersOf(item), ...readersOf(sameItem)])
    : item;
}
