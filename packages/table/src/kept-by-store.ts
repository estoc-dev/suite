import { committedBlobs, type Grouping, heldBlobs, type Query } from "@estoc/query";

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
