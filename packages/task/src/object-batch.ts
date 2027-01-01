import { type CollectionObject, collectionSchema } from "@estoc/collection";
import type { DataObject, Link } from "@estoc/object";
import { heldBlobs, type Query, type RowQuery } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { objectsReceivedFrom } from "./inbound.ts";

/**
 * - why: a Collection is a set and says nothing of why its roots are together, so it takes an Object Batch to say
 *   that they are one group and each a thing of its own.
 * - must: take an Object Batch for no more than that, as it says nothing of who made the roots or who chose them.
 */
export const objectBatchSchema = schema("Object Batch", { collection: link<CollectionObject>() });

export type ObjectBatchObject = DataObject<typeof objectBatchSchema>;

/** why: the Object Batch schema checks that `collection` is a link but leaves its target unrestricted. */
export function objectBatchesReceivedFrom(identity: Link<unknown>): RowQuery<typeof objectBatchSchema> {
  const objectBatches = objectsReceivedFrom(identity).rowsOf(objectBatchSchema);
  return objectBatches
    .rowsJoinedAt("collection", heldBlobs.rowsOf(collectionSchema))
    .collectionLinkedAt("left", objectBatches.memberType);
}

/**
 * why: a Collection that was handed over by itself is given and its roots are not, as nothing there says that they
 * are each a thing of its own.
 */
export const rootsReceivedFrom = (identity: Link<unknown>): Query =>
  objectsReceivedFrom(identity).union(
    objectBatchesReceivedFrom(identity)
      .blobsLinkedAt("collection")
      .rowsOf(collectionSchema)
      .rowsUnnestedAt("roots")
      .blobsLinkedAt("item"),
  );
