import {
  type Blobs,
  committedBlobs,
  type committedRootSchema,
  committedRoots,
  type Grouping,
  heldBlobs,
  isRows,
  type Rows,
} from "@estoc/query";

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

/**
 * why: the members of the input are the rows of the roots whatever a query reads them as, and a store holds none
 * of those rows. So where they are read as blobs or as objects, and held as their links alone, these rows are what
 * gives the object of each link.
 */
export const rowsOfInputHeldAsLinks = (collection: Blobs): Rows<typeof committedRootSchema> | undefined =>
  collection.query.of === "input" && !isRows(collection) ? committedRoots : undefined;

export const dependenciesReadOf = (dependency: Blobs | Grouping): readonly (Blobs | Grouping)[] =>
  collectionKeptByStore(dependency) === undefined ? dependency.query.dependencies : [];
