import { type Blobs, committedBlobs, type Grouping, heldBlobs } from "@estoc/query";

/**
 * - why: read of the blobs that the store keeps, and of no closure walked from its roots. A store holds the closure
 *   of its roots, each blob since the revision of the first root that reached it, which is what these two
 *   collections are declared of the input as.
 * - why: a `RecordStore` gives statements for roots beside the blobs of the store it wraps, so of one these two are
 *   the blobs of that store, Records among them, and not what the statements reach.
 */
export function collectionKeptByStore({ query }: Blobs | Grouping): "heldBlobs" | "committedBlobs" | undefined {
  const { link } = query.object;
  if (link === heldBlobs.query.object.link) return "heldBlobs";
  return link === committedBlobs.query.object.link ? "committedBlobs" : undefined;
}

export const dependenciesReadOf = (dependency: Blobs | Grouping): readonly (Blobs | Grouping)[] =>
  collectionKeptByStore(dependency) === undefined ? dependency.query.dependencies : [];
