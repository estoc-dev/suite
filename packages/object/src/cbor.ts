import { decode, type ObjectCreator, type Simple, type Tag } from "cbor2";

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

/** why: an item of its own rather than the value, as CBOR has an undefined, which is a value and not the absence of one. */
export interface CborItem {
  readonly value: CborValue;
}

/**
 * why: an item nests in so many arrays, maps and tags at most, so that whether bytes are an item, and
 * which links they hold, turn on the bytes alone and not on the stack left to read them.
 */
export const nestingLimit = 256;

const byteStringType = 2;
const textStringType = 3;
const arrayType = 4;
const mapType = 5;
const tagType = 6;
const simpleOrFloatType = 7;
const indefiniteLength = 31;
const breakByte = 0xff;

interface Container {
  itemsLeft: number;
  itemsRead: number;
  readonly depth: number;
  readonly isMap: boolean;
  readonly chunkType: number | undefined;
}

function headAt(
  bytes: Uint8Array,
  at: number,
  info: number,
): { readonly argument: number; readonly end: number } | undefined {
  if (info < 24) return { argument: info, end: at + 1 };
  if (info > 27) return undefined;
  const end = at + 1 + 2 ** (info - 24);
  if (end > bytes.length) return undefined;
  let argument = 0;
  for (const byte of bytes.subarray(at + 1, end)) argument = argument * 256 + byte;
  return { argument, end };
}

/**
 * why: well-formedness is read here, after [RFC 8949 appendix C](https://www.rfc-editor.org/rfc/rfc8949#appendix-C),
 * and not left to cbor2, which reads bytes cut short inside an item beyond their end with a DataView: the
 * RangeError that throws is also what running out of stack throws, and only the one says the bytes are no item.
 */
function isWellFormed(bytes: Uint8Array): boolean {
  const containers: Container[] = [{ itemsLeft: 1, itemsRead: 0, depth: 0, isMap: false, chunkType: undefined }];
  let at = 0;
  for (let container = containers.at(-1); container !== undefined; container = containers.at(-1)) {
    if (container.itemsLeft === 0) {
      containers.pop();
      continue;
    }
    const initial = bytes[at];
    if (initial === undefined) return false;
    if (initial === breakByte) {
      if (container.itemsLeft !== Number.POSITIVE_INFINITY) return false;
      if (container.isMap && container.itemsRead % 2 !== 0) return false;
      container.itemsLeft = 0;
      at++;
      continue;
    }
    const type = initial >> 5;
    const info = initial & 0x1f;
    if (container.chunkType !== undefined && (type !== container.chunkType || info === indefiniteLength)) return false;
    container.itemsLeft--;
    container.itemsRead++;
    if (info === indefiniteLength) {
      if (type < byteStringType || type > mapType) return false;
      at++;
      const isString = type === byteStringType || type === textStringType;
      const depth = isString ? container.depth : container.depth + 1;
      if (depth > nestingLimit) return false;
      const chunkType = isString ? type : undefined;
      containers.push({ itemsLeft: Number.POSITIVE_INFINITY, itemsRead: 0, depth, isMap: type === mapType, chunkType });
      continue;
    }
    const head = headAt(bytes, at, info);
    if (head === undefined) return false;
    const { argument } = head;
    at = head.end;
    if (type === byteStringType || type === textStringType) {
      if (argument > bytes.length - at) return false;
      at += argument;
    } else if (type === arrayType || type === mapType || type === tagType) {
      const depth = container.depth + 1;
      if (depth > nestingLimit) return false;
      const itemsLeft = type === arrayType ? argument : type === mapType ? 2 * argument : 1;
      containers.push({ itemsLeft, itemsRead: 0, depth, isMap: type === mapType, chunkType: undefined });
    } else if (type === simpleOrFloatType && info === 24 && argument < 32) {
      return false;
    }
  }
  return at === bytes.length;
}

const createObject: ObjectCreator = (entries) =>
  new CborMap(entries.map(([key, value]) => [key as CborValue, value as CborValue]));

const options = {
  ignoreGlobalTags: true,
  // why: the depth is read before cbor2 reads the bytes, so that it is bounded by `nestingLimit` alone.
  maxDepth: Number.POSITIVE_INFINITY,
  createObject,
};

export function cborItemIn(bytes: Uint8Array): CborItem | undefined {
  if (!isWellFormed(bytes)) return undefined;
  try {
    return { value: decode<CborValue>(bytes, options) };
  } catch (error) {
    // why: in bytes that are well formed, cbor2 refuses only a string that is not UTF-8, which its TextDecoder throws as a TypeError.
    if (error instanceof TypeError) return undefined;
    throw error;
  }
}
