import { signatureSchema } from "@estoc/identity";
import { link, schema } from "@estoc/schema";
import { recordedWrittenObjects } from "@estoc/task";

const recordedSignatureSchema = schema("Recorded signature", { object: link(), signature: link() });

/**
 * why: it goes by what the store records as written rather than by the signatures it holds, since a
 * signature that the store holds may have no record, as one that came in with a bundle has none.
 */
export const recordedSignatures = recordedWrittenObjects
  .blobsLinkedAt("object")
  .rowsOf(signatureSchema)
  .rowsTaking(recordedSignatureSchema, (taking) => [taking.field("object", "object"), taking.link("signature")]);
