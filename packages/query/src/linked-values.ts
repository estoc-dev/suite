import { type Bytes, blobsOf, type Link, LinkValue, setOf, type TypedObject } from "@estoc/object";

export const linkTo = ({ link }: { readonly link: Link<unknown> }): LinkValue<unknown> => new LinkValue(link);

export interface LinkedValue {
  readonly blobs: readonly Bytes<unknown>[];
}

/**
 * why: a link that an object linked to holds is taken as that link alone, such as one that rows are compared
 * with, so what it leads to is not gathered by way of the object.
 */
export const linkedValueOf = (object: TypedObject): LinkedValue => ({ blobs: blobsOf(object) });

export function blobsOfDeclaration(object: TypedObject, values: readonly LinkedValue[]): Bytes<unknown>[] {
  const blobs = [...blobsOf(object), ...values.flatMap(({ blobs }) => blobs)];
  return [...new Map(blobs.map((blob) => [blob.link, blob])).values()];
}

/**
 * why: held in the order and without the repeats of the set of their links, which is what their object holds,
 * so what is declared holds the same as what is read back of it.
 */
export function inSetOrder<T>(items: readonly T[], linkOf: (item: T) => Link<unknown>): T[] {
  const byLink = new Map(items.map((item) => [linkOf(item), item]));
  return setOf(Array.from(byLink.keys(), (link) => new LinkValue(link))).flatMap(({ link }) => byLink.get(link) ?? []);
}
