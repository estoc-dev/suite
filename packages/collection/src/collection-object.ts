import {
  type Blob,
  computeLink,
  type DataObject,
  encodeObject,
  type Link,
  LinkValue,
  ObjectValue,
  objectFormat,
  setOf,
} from "@estoc/object";
import { link, schema, set } from "@estoc/schema";
import type { Collection } from "./collection.ts";

export const collectionSchema = schema("Collection", { roots: set(link()) });

export type CollectionObject = DataObject<typeof collectionSchema>;

export const encodeCollection = (roots: Collection<Blob>): CollectionObject =>
  encodeObject(collectionSchema, { roots: setOf(roots) });

/**
 * why: of the roots and not of the blobs, as the blobs follow from the roots, and two collections of the same blobs
 * may have different roots.
 */
export function computeCollectionName(roots: Iterable<Link<unknown>>): Link<unknown> {
  // why: not the link of what `encodeCollection` gives, which takes the blob of each root, where the name is of
  // their links alone.
  const fields = { roots: setOf(Array.from(roots, (root) => new LinkValue(root))) };
  return computeLink(objectFormat.encode(new ObjectValue(collectionSchema.link, fields)));
}
