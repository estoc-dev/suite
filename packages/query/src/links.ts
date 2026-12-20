import { type Link, LinkValue, setOf } from "@estoc/object";

export const linkTo = ({ link }: { readonly link: Link<unknown> }): LinkValue<unknown> => new LinkValue(link);

/**
 * why: held in the order and without the repeats of the set of their links, which is what their object holds,
 * so what is declared holds the same as what is read back of it.
 */
export function inSetOrder<T>(items: readonly T[], linkOf: (item: T) => Link<unknown>): T[] {
  const byLink = new Map(items.map((item) => [linkOf(item), item]));
  return setOf(Array.from(byLink.keys(), (link) => new LinkValue(link))).flatMap(({ link }) => byLink.get(link) ?? []);
}
