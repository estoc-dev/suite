import { identityKit, type signatureSchema, type signedIdentitySchema } from "@estoc/identity";
import { type DataObject, type DataOf, objectFitting, Reference, type SchemaObject } from "@estoc/object";
import { heldBlobs, NamedFunction, type Query, type RowQuery } from "@estoc/query";
import { link, schema } from "@estoc/schema";

const { signatures } = identityKit;

export const verifiedSignatureFields = {
  identifier: link(),
  signedIdentity: link<DataObject<typeof signedIdentitySchema>>(),
  signature: link<DataObject<typeof signatureSchema>>(),
  object: link(),
  key: link(),
};

export const verifiedSignatureSchema = schema("Verified Signature", verifiedSignatureFields);

export type VerifiedSignatureData = DataOf<typeof verifiedSignatureSchema>;

/** why: of any title, so that rows that hold what each signature signs besides are taken as well. */
export type SchemaWithVerifiedSignature = SchemaObject<{
  readonly title: string;
  readonly fields: (typeof verifiedSignatureSchema)["fields"];
}>;

export const verifiedSignaturesOfObject = new NamedFunction(
  "a5f9b0eb-087f-49f4-80c1-861b9c69a100",
  "verified signatures",
  verifiedSignatureSchema,
  async function* (object) {
    const signatureObject = objectFitting(object, signatures.schema);
    if (signatureObject === undefined) return;
    const signature = await signatures.verify(signatureObject);
    yield {
      identifier: Reference.fromBlob(signature.signedIdentity.identity.root.object),
      signedIdentity: Reference.fromBlob(signature.signedIdentity.object),
      signature: Reference.fromBlob(signature.object),
      object: signature.object.data.object,
      key: Reference.fromBlob(signature.key.object),
    };
  },
);

/**
 * must: a row says nothing of whether the signature is honored, which depends on the identity
 * versions a reader has seen; the reader checks that apart.
 */
export function verifiedSignaturesOver(blobs: Query): RowQuery<typeof verifiedSignatureSchema> {
  return blobs.rowsOfFunction(verifiedSignaturesOfObject);
}

export function verifiedSignaturesOf(schema: SchemaObject, blobs: Query): RowQuery<typeof verifiedSignatureSchema> {
  return verifiedSignaturesOver(
    blobs.rowsOf(signatures.schema).rowsJoinedAt("object", heldBlobs.rowsOf(schema)).blobsLinkedAt("left"),
  );
}
