import { type Blob, Reference, type SetValue, setOf } from "@estoc/object";

export const linkTo = (blob: Blob): Reference<unknown> => Reference.fromBlob(blob);

/**
 * - why: the items are given in the order and without the repeats of the set of their links, which is what their
 *   object holds, so what is declared holds the same as what is read back of it.
 * - why: the set is given with the items, and their object holds it. A link of it holds the blobs of every item
 *   that names the blob it leads to, and a set made again of the items given would hold those of one item alone.
 */
export function linkSetOf<T>(
  items: readonly T[],
  blobOf: (item: T) => Blob,
): { readonly links: SetValue<Reference<unknown>>; readonly items: T[] } {
  const byLink = new Map(items.map((item) => [blobOf(item).link, item]));
  const links = setOf(items.map((item) => linkTo(blobOf(item))));
  return { links, items: links.flatMap(({ link }) => byLink.get(link) ?? []) };
}
