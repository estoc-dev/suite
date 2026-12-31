import type { CollectionObject } from "@estoc/collection";
import type { DataObject, Link } from "@estoc/object";
import type { RowQuery } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { blobsReceivedFrom } from "./inbound.ts";

/**
 * - must: take a Receipt for the word of an identity only where it is read among what that identity handed over,
 *   as `receiptsReceivedFrom` reads it. It bears no signature, so nothing in it says whose it is.
 * - must: hand a Receipt only to one that may read the collection, as its closure holds the whole of it.
 */
export const receiptSchema = schema("Receipt", { collection: link<CollectionObject>() });

export type ReceiptObject = DataObject<typeof receiptSchema>;

export const receiptsReceivedFrom = (identity: Link<unknown>): RowQuery<typeof receiptSchema> =>
  blobsReceivedFrom(identity).rowsOf(receiptSchema);
