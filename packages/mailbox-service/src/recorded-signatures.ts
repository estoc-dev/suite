import { memberObjectOf } from "@estoc/collection";
import { signatureSchema } from "@estoc/identity";
import { link, schema } from "@estoc/schema";
import { recordedWrittenObjects } from "@estoc/task";

const recordedSignatureSchema = schema("Recorded signature", { object: link(), signature: link() });

const signature = memberObjectOf(signatureSchema);

/**
 * why: it goes by what the store records as written rather than by the signatures it holds, since a
 * signature that the store holds may have no record, as one that came in with a bundle has none.
 */
export const recordedSignatures = recordedWrittenObjects.linksAt("object").rowsTaking(recordedSignatureSchema, {
  object: signature.field("object"),
  signature: signature.link,
});
