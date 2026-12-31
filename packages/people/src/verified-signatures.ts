import { identityKit, type identitySchema, type signatureSchema } from "@estoc/identity";
import { type DataObject, type DataOf, objectFitting, type SchemaObject } from "@estoc/object";
import { NamedFunction, type Query, type RowQuery } from "@estoc/query";
import { link, schema } from "@estoc/schema";

const { signatures } = identityKit;

export const verifiedSignatureSchema = schema("Verified Signature", {
  identity: link<DataObject<typeof identitySchema>>(),
  signature: link<DataObject<typeof signatureSchema>>(),
  object: link(),
});

export type VerifiedSignatureData = DataOf<typeof verifiedSignatureSchema>;

export const verifiedSignaturesOfObject = new NamedFunction(
  "a5f9b0eb-087f-49f4-80c1-861b9c69a100",
  "verified signatures",
  verifiedSignatureSchema,
  async function* (object) {
    const signatureObject = objectFitting(object, signatures.schema);
    if (signatureObject === undefined) return;
    const signature = await signatures.verify(signatureObject);
    yield {
      identity: signature.identity.object,
      signature: signature.object,
      object: await signature.object.readLinkedBlob(signature.signedObject),
    };
  },
);

export function verifiedSignaturesOver(blobs: Query): RowQuery<typeof verifiedSignatureSchema> {
  return blobs.rowsOfFunction(verifiedSignaturesOfObject);
}

export function verifiedSignaturesOf(schema: SchemaObject, blobs: Query): RowQuery<typeof verifiedSignatureSchema> {
  const candidates = blobs.rowsOf(signatures.schema);
  const signedObjects = candidates.blobsLinkedAt("object").rowsOf(schema);
  return verifiedSignaturesOver(candidates.rowsJoinedAt("object", signedObjects).blobsLinkedAt("left"));
}
