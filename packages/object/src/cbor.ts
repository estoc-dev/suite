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

export function cborSequenceIn(bytes: Uint8Array): readonly CborValue[] | undefined {
  // why: cbor2 refuses bytes that are no CBOR sequence with errors of several classes, so every error it throws is taken to say so.
  try {
    return [...decodeSequence<CborValue>(bytes, options)];
  } catch {
    return undefined;
  }
}

export function bytesReadFor(tag: Tag): Uint8Array {
  const bytes = getEncoded(tag);
  if (bytes === undefined) throw new Error("the tag is not read from bytes");
  return bytes;
}
