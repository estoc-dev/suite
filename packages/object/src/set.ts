import { sortCoreDeterministic } from "cbor2/sorts";
import { mergeClosureSources, type Value } from "./value.ts";
import { encodeValue } from "./value-encoding.ts";

declare const marksSet: unique symbol;

/**
 * why: an array reads as a set only once it is in order, so the mark comes from `setOf`, or from the
 * schema that found the data of an object to fit.
 */
export type SetValue<T> = readonly T[] & { readonly [marksSet]: true };

type EncodedItem<T> = [item: T, value: undefined, bytes: Uint8Array];

function encodeItem<T extends Value>(item: T): EncodedItem<T> {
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
  const uniqueItems: EncodedItem<T>[] = [];
  for (const encodedItem of Array.from(items, encodeItem).sort(sortCoreDeterministic)) {
    const last = uniqueItems.at(-1);
    if (last === undefined || sortCoreDeterministic(last, encodedItem) !== 0) uniqueItems.push(encodedItem);
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the item merged is a reference of the same link where the two are, and the first of them otherwise.
    else last[0] = mergeClosureSources(last[0], encodedItem[0]) as T;
  }
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the items are in strictly increasing encoded order here, which is what the mark tells.
  return uniqueItems.map(([item]) => item) as readonly T[] as SetValue<T>;
}
