import { BareLink, isValueList, type Value } from "@estoc/object";

const encoder = new TextEncoder();

function compareSequences<T>(one: Iterable<T>, other: Iterable<T>, compareItems: (one: T, other: T) => number): number {
  const others = other[Symbol.iterator]();
  for (const item of one) {
    const next = others.next();
    if (next.done === true) return 1;
    const compared = compareItems(item, next.value);
    if (compared !== 0) return compared;
  }
  return others.next().done === true ? 0 : -1;
}

const compareNumbers = (one: number, other: number): number => one - other;

/**
 * - why: the order is told of the values and of no way they are kept, so what keeps them otherwise is held to it:
 *   an integer by its size, false before true, a string by the bytes of its UTF-8, a link by its digest, bytes and
 *   the items of an array or a set one after another, where what the other begins with comes first.
 * - why: a value left out comes before any that is held.
 */
export function compareValues(one: Value | undefined, other: Value | undefined): number {
  if (one === undefined || other === undefined) return Number(one !== undefined) - Number(other !== undefined);
  if (typeof one === "number" && typeof other === "number") return one - other;
  if (typeof one === "boolean" && typeof other === "boolean") return Number(one) - Number(other);
  if (typeof one === "string" && typeof other === "string")
    return compareSequences(encoder.encode(one), encoder.encode(other), compareNumbers);
  if (one instanceof BareLink && other instanceof BareLink) return compareValues(one.link, other.link);
  if (one instanceof Uint8Array && other instanceof Uint8Array) return compareSequences(one, other, compareNumbers);
  if (isValueList(one) && isValueList(other)) return compareSequences(one, other, compareValues);
  throw new Error("values of two types have no order between them");
}

export const holdSame = (one: Value | undefined, other: Value | undefined): boolean =>
  one !== undefined && other !== undefined && compareValues(one, other) === 0;
