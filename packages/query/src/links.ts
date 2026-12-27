import { type Blob, type SetValue, setOf } from "@estoc/object";

/**
 * why: the items are given in the order and without the repeats of the set of their links, which is what their
 * object holds, so what is declared holds the same as what is read back of it.
 */
export function linkSetOf<T>(
  items: readonly T[],
  blobOf: (item: T) => Blob,
): { readonly blobs: SetValue<Blob>; readonly items: T[] } {
  const byLink = new Map(items.map((item) => [blobOf(item).link, item]));
  const blobs = setOf(items.map(blobOf));
  return { blobs, items: blobs.flatMap(({ link }) => byLink.get(link) ?? []) };
}
