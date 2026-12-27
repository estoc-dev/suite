import {
  committedBlobs,
  type committedRootSchema,
  committedRoots,
  type Grouping,
  heldBlobs,
  isRowQuery,
  type Query,
  type RowQuery,
} from "@estoc/query";

/**
 * why: read of the blobs that the store keeps, and of no closure walked from its roots. A store holds the closure
 * of its roots, each blob since the revision of the first root that reached it, which is what these two
 * queries are declared of the input as.
 */
export function queryKeptByStore({ node }: Query | Grouping): "heldBlobs" | "committedBlobs" | undefined {
  const { link } = node.object;
  if (link === heldBlobs.node.object.link) return "heldBlobs";
  return link === committedBlobs.node.object.link ? "committedBlobs" : undefined;
}

/**
 * why: the members of the input are the rows of the roots whatever a query reads them as, and a store may lack
 * those rows. So where they are read as blobs or as objects, and held as their links alone, these rows are what
 * gives the object of each link.
 */
export const rowsOfInputHeldAsLinks = (query: Query): RowQuery<typeof committedRootSchema> | undefined =>
  query.node.of === "input" && !isRowQuery(query) ? committedRoots : undefined;

export const dependenciesReadOf = (dependency: Query | Grouping): readonly (Query | Grouping)[] =>
  queryKeptByStore(dependency) === undefined ? dependency.node.dependencies : [];
