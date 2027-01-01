import { signatureSchema } from "@estoc/identity";
import { recordedSignedObjects } from "@estoc/keyring";
import { link, schema } from "@estoc/schema";

const recordedSignatureSchema = schema("Recorded signature", { object: link(), signature: link() });

/**
 * why: it goes by what the store records that it signed rather than by the signatures it holds, since a
 * signature that the store holds may have no record, as one that came in with a bundle has none.
 */
export const recordedSignatures = recordedSignedObjects
  .blobsLinkedAt("signature")
  .rowsOf(signatureSchema)
  .rowsTaking(recordedSignatureSchema, (taking) => [taking.field("object", "object"), taking.link("signature")]);
