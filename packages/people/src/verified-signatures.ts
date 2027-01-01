import { type identitySchema, signatureSchema } from "@estoc/identity";
import type { DataObject, DataOf, SchemaObject } from "@estoc/object";
import type { Query, RowQuery } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { recordedSignatureVerifications } from "./signature-verifications.ts";

export const verifiedSignatureSchema = schema("Verified Signature", {
  identity: link<DataObject<typeof identitySchema>>(),
  signature: link<DataObject<typeof signatureSchema>>(),
  object: link(),
});

export type VerifiedSignatureData = DataOf<typeof verifiedSignatureSchema>;

/**
 * - must: give `peopleServices` to the host of the store, as a Signature whose verification the store did not record
 *   has no row.
 * - must: take a row for what its identity signed only where this is read of a snapshot of that store. The
 *   verifications are read of the `roots`, which in another input may be what a stranger sent, whatever `blobs` are.
 */
export function verifiedSignaturesOver(blobs: Query): RowQuery<typeof verifiedSignatureSchema> {
  return recordedSignatureVerifications
    .rowsWhere("isVerified", true)
    .rowsJoinedAt("signature", blobs.rowsOf(signatureSchema))
    .rowsTaking(verifiedSignatureSchema, (taking) => [
      taking.fieldAt("identity", "right", "identity"),
      taking.field("signature", "right"),
      taking.fieldAt("object", "right", "object"),
    ]);
}

/** must: read this of what `verifiedSignaturesOver` is to be read of, and give the host the same services. */
export function verifiedSignaturesOf(schema: SchemaObject, blobs: Query): RowQuery<typeof verifiedSignatureSchema> {
  const candidates = blobs.rowsOf(signatureSchema);
  const signedObjects = candidates.blobsLinkedAt("object").rowsOf(schema);
  return verifiedSignaturesOver(candidates.rowsJoinedAt("object", signedObjects).blobsLinkedAt("left"));
}
