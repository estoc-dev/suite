import { decodeSequence, getEncoded, type ObjectCreator, type Simple, type Tag } from "cbor2";

/** why: the entries of a map are kept as CBOR gives them, as two keys that CBOR tells apart, such as 1 and 1.0, are one key of a JavaScript map. */
export class CborMap {
  readonly entries: readonly (readonly [CborValue, CborValue])[];

  constructor(entries: readonly (readonly [CborValue, CborValue])[]) {
    this.entries = entries;
  }
}

export type CborValue =
  | boolean
  | number
  | bigint
  | string
  | null
  | undefined
  | Uint8Array
  | Simple
  | Tag
  | readonly CborValue[]
  | CborMap;

const createObject: ObjectCreator = (entries) =>
  new CborMap(entries.map(([key, value]) => [key as CborValue, value as CborValue]));

const options = { ignoreGlobalTags: true, saveOriginal: true, createObject };

let itemOf: (value: CborValue) => CborItem;
let valueOfItem: (item: CborItem) => CborValue;

/**
 * why: an item is made by reading a sequence here alone, so that what reads it gets the maps and tags of this
 * reading, and not the ones another decoder gives.
 */
export class CborItem {
  readonly #value: CborValue;

  private constructor(value: CborValue) {
    this.#value = value;
  }

  static {
    itemOf = (value) => new CborItem(value);
    valueOfItem = (item) => item.#value;
  }
}

export class CborSequence {
  readonly items: readonly CborItem[];

  constructor(bytes: Uint8Array) {
    // why: cbor2 refuses bytes that are no CBOR sequence with errors of several classes, so every error it throws is taken to say so.
    try {
      this.items = [...decodeSequence<CborValue>(bytes, options)].map(itemOf);
    } catch (cause) {
      throw new Error("the bytes are not a CBOR sequence", { cause });
    }
  }
}

export function valueIn(item: CborItem): CborValue {
  return valueOfItem(item);
}

export function byteStringIn(item: CborItem): Uint8Array | undefined {
  const value = valueOfItem(item);
  return value instanceof Uint8Array ? value : undefined;
}

export function bytesReadFor(tag: Tag): Uint8Array {
  const bytes = getEncoded(tag);
  if (bytes === undefined) throw new Error("the tag is not read from bytes");
  return bytes;
}
