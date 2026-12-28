import { computeLink, type Link, LinkValue, ObjectValue, objectFormat, setOf } from "@estoc/object";
import { link, schema, set } from "@estoc/schema";

const closedCollectionSchema = schema("Closed Collection", { roots: set(link()) });

/**
 * why: of the roots and not of the blobs, as the blobs follow from the roots, and two collections of the same blobs
 * may have different roots.
 */
export function computeCollectionName(roots: Iterable<Link<unknown>>): Link<unknown> {
  // why: not by `encodeObject`, which takes the blob of each root, where the name is of their links alone.
  const fields = { roots: setOf(Array.from(roots, (root) => new LinkValue(root))) };
  return computeLink(objectFormat.encode(new ObjectValue(closedCollectionSchema.link, fields)));
}
