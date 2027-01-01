import type { Link } from "@estoc/object";
import { heldBlobs, type ObjectQuery, type RowQuery, roots, rowType } from "@estoc/query";
import { heldMailboxKeys } from "./held-mailbox-keys.ts";
import { openedBundleSchema, sealedBundleSchema } from "./schema.ts";

const heldSealedBundles = heldBlobs.rowsOf(sealedBundleSchema);

export const recordedOpenedBundles: RowQuery<typeof openedBundleSchema> = roots.rowsOf(openedBundleSchema);

export const objectsOpenedAt = (mailbox: Link<unknown>): ObjectQuery =>
  recordedOpenedBundles
    .rowsJoinedAt("sealedBundle", heldSealedBundles.rowsWhere("mailbox", mailbox))
    .collectionLinkedAt("left", rowType(openedBundleSchema))
    .blobsLinkedAt("object")
    .objects();

const sealedBundlesWithKeys = heldSealedBundles
  .rowsJoinedWhere(heldMailboxKeys, (sides) => [sides.same("mailbox", "mailbox")])
  .collectionLinkedAt("left", rowType(sealedBundleSchema));

const linksOfSealedBundlesWithKeys = sealedBundlesWithKeys.linkRows();

export const sealedBundlesToOpen: RowQuery<typeof sealedBundleSchema> = linksOfSealedBundlesWithKeys
  .rowsLeftJoinedWhere(recordedOpenedBundles, (sides) => [sides.same("link", "sealedBundle")])
  .rowsLacking("right")
  .collectionLinkedAt("left", linksOfSealedBundlesWithKeys.memberType)
  .collectionLinkedAt("link", rowType(sealedBundleSchema));
