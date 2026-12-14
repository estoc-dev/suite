import type { Value } from "./value.ts";
import { encodeValue } from "./value-encoding.ts";

declare const marksSet: unique symbol;

/**
 * why: an array reads as a set only once it is in order, so the mark comes from `setOf`, or from the
 * schema that found the data of an object to fit.
 */
export type SetValue<T> = readonly T[] & { readonly [marksSet]: true };

function orderOf(a: Uint8Array, b: Uint8Array): number {
  const at = a.findIndex((byte, index) => byte !== b[index]);
  return at === -1 || at >= b.length ? a.length - b.length : (a[at] as number) - (b[at] as number);
}

/**
 * why: items are ordered by the bytes they encode to, as
 * [RFC 8949 section 4.2.1](https://www.rfc-editor.org/rfc/rfc8949#section-4.2.1) orders the keys of
 * a map, so the order is told from the bytes of an object, whatever its items are.
 */
export function encodedOrderOf(a: Value, b: Value): number {
  return orderOf(encodeValue(a), encodeValue(b));
}

export function setOf<T extends Value>(items: Iterable<T>): SetValue<T> {
  const encodedItems = Array.from(items, (item) => ({ item, bytes: encodeValue(item) }));
  encodedItems.sort((a, b) => orderOf(a.bytes, b.bytes));
  const uniqueItems = encodedItems.filter(
    ({ bytes }, at) => at === 0 || orderOf((encodedItems[at - 1] as (typeof encodedItems)[number]).bytes, bytes) !== 0,
  );
  return uniqueItems.map(({ item }) => item) as readonly T[] as SetValue<T>;
}
