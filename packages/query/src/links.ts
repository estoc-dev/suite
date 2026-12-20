import { type Blob, LinkValue, setOf } from "@estoc/object";

export const linkTo = (blob: Blob): LinkValue<unknown> => new LinkValue(blob);

/**
 * why: held in the order and without the repeats of the set of their links, which is what their object holds,
 * so what is declared holds the same as what is read back of it.
 */
export function inSetOrder<T>(items: readonly T[], blobOf: (item: T) => Blob): T[] {
  const byLink = new Map(items.map((item) => [blobOf(item).link, item]));
  return setOf(items.map((item) => linkTo(blobOf(item)))).flatMap(({ link }) => byLink.get(link) ?? []);
}
