import { identityKit, type SignatureData, type SignedIdentityData } from "@estoc/identity";
import { type EncodedObject, LinkValue, readObjectFitting, type Schema } from "@estoc/object";
import { heldBlobs, type LinkData, NamedFunction, type Rows } from "@estoc/query";
import { type DataOf, link, schema } from "@estoc/schema";

const { signatures } = identityKit;

export const verifiedSignatureFields = {
  identifier: link(),
  signedIdentity: link<EncodedObject<SignedIdentityData>>(),
  signature: link<EncodedObject<SignatureData>>(),
  object: link(),
  key: link(),
};

export const verifiedSignatureSchema = schema("Verified Signature", verifiedSignatureFields);

export type VerifiedSignatureData = DataOf<typeof verifiedSignatureSchema>;

export const verifiedSignaturesOfBlob = new NamedFunction(
  "a5f9b0eb-087f-49f4-80c1-861b9c69a100",
  "verified signatures",
  verifiedSignatureSchema,
  async function* ({ link }, reader) {
    const object = await readObjectFitting(reader, link, signatures.schema);
    if (object === undefined) return;
    const signature = await signatures.verify(object, reader);
    yield {
      identifier: new LinkValue(signature.signedIdentity.identity.identifier),
      signedIdentity: new LinkValue(signature.signedIdentity.link),
      signature: new LinkValue(signature.link),
      object: new LinkValue(signature.object),
      key: new LinkValue(signature.key.link),
    };
  },
);

/**
 * must: a row says nothing of whether the signature is honored, which depends on the identity
 * versions a reader has seen; the reader checks that apart.
 */
export function verifiedSignaturesOver(collection: Rows<LinkData>): Rows<VerifiedSignatureData> {
  return collection.rowsOfFunction(verifiedSignaturesOfBlob);
}

/**
 * why: a Signature that signs anything but a row of `schema` is left out before it is verified, so
 * the function does not fail on one that would not verify.
 */
export function verifiedSignaturesOf(schema: Schema, collection: Rows<LinkData>): Rows<VerifiedSignatureData> {
  return verifiedSignaturesOver(
    collection.rowsOf(signatures.schema).rowsJoinedAt("object", heldBlobs.rowsOf(schema)).linksAt("left"),
  );
}
