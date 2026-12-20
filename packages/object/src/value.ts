import { Blob, isLink, type Link } from "./link.ts";

let heldBlobsOf: (value: UntypedLinkValue) => readonly Blob[];

class UntypedLinkValue {
  readonly link: Link<unknown>;
  readonly #heldBlobs: readonly Blob[];

  constructor(target: Link<unknown> | Blob, heldBlobs: readonly Blob[] = target instanceof Blob ? [target] : []) {
    const link = target instanceof Blob ? target.link : target;
    if (!isLink(link)) throw new Error("a link is sha256: and 64 lowercase hex digits");
    this.link = link;
    this.#heldBlobs = heldBlobs;
  }

  static {
    heldBlobsOf = (value) => value.#heldBlobs;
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

// biome-ignore lint/nursery/noUnsafeTypeAssertion: the class takes no type parameter, so its constructor is given the one of `LinkValue<T>`.
export const LinkValue = UntypedLinkValue as new <T>(
  target: Link<T> | (Blob & { readonly link: Link<T> }),
) => LinkValue<T>;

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

function* collectLinkValues(value: Value): Generator<UntypedLinkValue> {
  if (value instanceof UntypedLinkValue) yield value;
  else if (Array.isArray(value)) for (const item of value) yield* collectLinkValues(item);
  else if (typeof value === "object" && !(value instanceof Uint8Array) && isMap(value))
    for (const member of Object.values(value)) yield* collectLinkValues(member);
}

export function* linksIn(value: Value): Generator<Link<unknown>> {
  for (const { link } of collectLinkValues(value)) yield link;
}

/** why: not exported from this package, so that what an object links to is read of the object. */
export function* collectHeldBlobs(value: Value): Generator<Blob> {
  for (const linkValue of collectLinkValues(value)) yield* heldBlobsOf(linkValue);
}

/**
 * - why: items that encode to the same bytes are one member of a set, and each may hold blobs that the
 *   others do not, so the member holds those of them all. Only a link is merged, as a set holds no
 *   array or map.
 * - must: the two items encode to the same bytes.
 */
export function mergeHeldBlobs(item: Value, sameItem: Value): Value {
  return item instanceof UntypedLinkValue && sameItem instanceof UntypedLinkValue
    ? new UntypedLinkValue(item.link, [...heldBlobsOf(item), ...heldBlobsOf(sameItem)])
    : item;
}
