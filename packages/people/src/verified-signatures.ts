import { identityKit, type signatureSchema, type signedIdentitySchema } from "@estoc/identity";
import { type DataObject, type DataOf, LinkValue, objectFitting, type SchemaObject } from "@estoc/object";
import { type Blobs, heldBlobs, NamedFunction, type Rows } from "@estoc/query";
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
      identifier: new LinkValue(signature.signedIdentity.identity.root.object),
      signedIdentity: new LinkValue(signature.signedIdentity.object),
      signature: new LinkValue(signature.object),
      object: new LinkValue(await signature.object.readLinkedBlob(signature.signedObject)),
      key: new LinkValue(signature.key.object),
    };
  },
);

/**
 * must: a row says nothing of whether the signature is honored, which depends on the identity
 * versions a reader has seen; the reader checks that apart.
 */
export function verifiedSignaturesOver(blobs: Blobs): Rows<typeof verifiedSignatureSchema> {
  return blobs.rowsOfFunction(verifiedSignaturesOfObject);
}

export function verifiedSignaturesOf(schema: SchemaObject, blobs: Blobs): Rows<typeof verifiedSignatureSchema> {
  return verifiedSignaturesOver(
    blobs.rowsOf(signatures.schema).rowsJoinedAt("object", heldBlobs.rowsOf(schema)).blobsLinkedAt("left"),
  );
}
