import { decodeSequence, getEncoded, type ObjectCreator, SequenceEvents, type Simple, type Tag } from "cbor2";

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
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: cbor2 gives what it decoded as unknown, which with these options is a `CborValue`.
  new CborMap(entries.map(([key, value]) => [key as CborValue, value as CborValue]));

const options = { ignoreGlobalTags: true, saveOriginal: true, createObject };

export class CborSequence {
  readonly items: readonly CborValue[];

  constructor(bytes: Uint8Array) {
    // why: cbor2 refuses bytes that are no CBOR sequence with errors of several classes, so every error it throws is taken to say so.
    try {
      this.items = [...decodeSequence<CborValue>(bytes, options)];
    } catch (cause) {
      throw new Error("the bytes are not a CBOR sequence", { cause });
    }
  }

  get onlyItem(): CborValue {
    if (this.items.length !== 1) throw new Error(`the bytes hold ${this.items.length} CBOR items, not one`);
    return this.items[0];
  }
}

const tagMajorType = 6;

export function startsWithTag(bytes: Uint8Array, tag: number): boolean {
  try {
    const head = new SequenceEvents(bytes).peek();
    return head !== undefined && head[0] === tagMajorType && head[2] === tag;
  } catch {
    return false;
  }
}

export function bytesReadFor(item: CborValue): Uint8Array {
  const bytes = getEncoded(item);
  if (bytes === undefined) throw new Error("the item is not a tag, an array or a map read from bytes");
  return bytes;
}
