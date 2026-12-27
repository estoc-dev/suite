import { type Blob, isLink, type Link } from "./link.ts";
import { AbsentBlob, type Scope } from "./scope.ts";
import { resolveBlob, scopeHolding } from "./tagged-object.ts";

/**
 * - why: CBOR marks a link with a tag, so in memory it is a value of its own, and a string or bytes
 *   are what they are whatever they hold.
 * - why: apart from `Reference`, as encoding needs the link alone, while a field also has the scope that its target
 *   is read of.
 */
export class BareLink {
  readonly link: Link<unknown>;

  constructor(link: Link<unknown>) {
    if (!isLink(link)) throw new Error("a link is sha256: and 64 lowercase hex digits");
    this.link = link;
  }
}

export class Reference<T> extends BareLink {
  declare readonly link: Link<T>;
  // why: a getter keeps the scope out of copies and comparisons based on own enumerable properties.
  readonly #scope: Scope;

  constructor(link: Link<T>, scope: Scope) {
    super(link);
    this.#scope = scope;
  }

  static fromBlob<T>(blob: Blob & { readonly link: Link<T> }): Reference<T> {
    return new Reference(blob.link, scopeHolding(blob));
  }

  async read(): Promise<Blob> {
    const blob = await resolveBlob(this.link, this.#scope);
    if (blob === undefined) throw new AbsentBlob(this.link);
    return blob;
  }

  get scope(): Scope {
    return this.#scope;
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

/**
 * why: a link is read of the references to it, and not of the scopes of all the references, as the scope of a
 * reference to another link may give for it an object that reads less than the one a reference to it reads.
 */
export function scopeOfReferencesIn(value: Value): Scope {
  const references = Array.from(collectLinks(value)).filter((link) => link instanceof Reference);
  return {
    async get(link) {
      for (const reference of references) {
        const blob = reference.link === link ? await resolveBlob(link, reference.scope) : undefined;
        if (blob !== undefined) return blob;
      }
      return undefined;
    },
  };
}
