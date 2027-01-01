import type { Link } from "@estoc/object";
import { heldBlobs, type ObjectQuery, type RowQuery, roots, rowType } from "@estoc/query";
import { openedBundleSchema, sealedBundleSchema } from "./schema.ts";

export const recordedOpenedBundles: RowQuery<typeof openedBundleSchema> = roots.rowsOf(openedBundleSchema);

export const objectsOpenedAt = (mailbox: Link<unknown>): ObjectQuery =>
  recordedOpenedBundles
    .rowsJoinedAt("sealedBundle", heldBlobs.rowsOf(sealedBundleSchema).rowsWhere("mailbox", mailbox))
    .collectionLinkedAt("left", rowType(openedBundleSchema))
    .blobsLinkedAt("object")
    .objects();
