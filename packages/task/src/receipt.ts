import { type CollectionObject, collectionSchema } from "@estoc/collection";
import type { DataObject, Link } from "@estoc/object";
import { heldBlobs, type RowQuery } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { objectsReceivedFrom } from "./inbound.ts";

/**
 * - must: take a Receipt for the word of an identity only where an Inbound that the receiver itself recorded says
 *   that identity handed it over. It bears no signature, so nothing in it says whose it is.
 * - must: hand a Receipt only to one that may read the collection, as its closure holds the whole of it.
 */
export const receiptSchema = schema("Receipt", { collection: link<CollectionObject>() });

export type ReceiptObject = DataObject<typeof receiptSchema>;

/**
 * why: a Receipt that another store made may link to anything under `collection`, so the receipts are those that
 * are joined to a Collection there, which leaves out a Receipt that links to something else.
 */
export function receiptsReceivedFrom(identity: Link<unknown>): RowQuery<typeof receiptSchema> {
  const receipts = objectsReceivedFrom(identity).rowsOf(receiptSchema);
  return receipts
    .rowsJoinedAt("collection", heldBlobs.rowsOf(collectionSchema))
    .collectionLinkedAt("left", receipts.memberType);
}
