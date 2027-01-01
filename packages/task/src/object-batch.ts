import { type CollectionObject, collectionSchema } from "@estoc/collection";
import type { DataObject, Link } from "@estoc/object";
import { heldBlobs, type Query, type RowQuery, rowType } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { objectsReceivedFrom } from "./inbound.ts";

/**
 * - why: a Collection is a set and says nothing of why its roots are together, so it takes an Object Batch to say
 *   that they are one group and each a thing of its own.
 * - must: do not take the identity that handed over an Object Batch for the one that made its roots or chose them,
 *   as nothing in it or in its Inbound says so.
 */
export const objectBatchSchema = schema("Object Batch", { collection: link<CollectionObject>() });

export type ObjectBatchObject = DataObject<typeof objectBatchSchema>;

/** why: the Object Batch schema checks that `collection` is a link but leaves its target unrestricted. */
const objectBatchesWithCollectionsReceivedFrom = (identity: Link<unknown>) =>
  objectsReceivedFrom(identity)
    .rowsOf(objectBatchSchema)
    .rowsJoinedAt("collection", heldBlobs.rowsOf(collectionSchema));

export const objectBatchesReceivedFrom = (identity: Link<unknown>): RowQuery<typeof objectBatchSchema> =>
  objectBatchesWithCollectionsReceivedFrom(identity).collectionLinkedAt("left", rowType(objectBatchSchema));

/**
 * why: a Collection that was handed over by itself is given and its roots are not, as nothing there says that they
 * are each a thing of its own.
 */
export const rootsReceivedFrom = (identity: Link<unknown>): Query =>
  objectsReceivedFrom(identity).union(
    objectBatchesWithCollectionsReceivedFrom(identity)
      .collectionLinkedAt("right", rowType(collectionSchema))
      .rowsUnnestedAt("roots")
      .blobsLinkedAt("item"),
  );
