import { sortCoreDeterministic } from "cbor2/sorts";
import type { Value } from "./value.ts";
import { encodeValue } from "./value-encoding.ts";

declare const marksSet: unique symbol;

/**
 * why: an array reads as a set only once it is in order, so the mark comes from `setOf`, or from the
 * schema that found the data of an object to fit.
 */
export type SetValue<T> = readonly T[] & { readonly [marksSet]: true };

function encodeItem<T extends Value>(item: T): [item: T, value: undefined, bytes: Uint8Array] {
  return [item, undefined, encodeValue(item)];
}

/**
 * why: items are ordered by the bytes they encode to, with the comparison that orders the keys of a
 * map as [RFC 8949 section 4.2.1](https://www.rfc-editor.org/rfc/rfc8949#section-4.2.1) asks, so the
 * order is told from the bytes of an object, whatever its items are.
 */
export function encodedOrderOf(a: Value, b: Value): number {
  return sortCoreDeterministic(encodeItem(a), encodeItem(b));
}

export function setOf<T extends Value>(items: Iterable<T>): SetValue<T> {
  const encodedItems = Array.from(items, encodeItem).sort(sortCoreDeterministic);
  const uniqueItems = encodedItems.filter(
    (encodedItem, at) =>
      at === 0 || sortCoreDeterministic(encodedItems[at - 1] as (typeof encodedItems)[number], encodedItem) !== 0,
  );
  return uniqueItems.map(([item]) => item) as readonly T[] as SetValue<T>;
}
