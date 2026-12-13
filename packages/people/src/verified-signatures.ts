import { identityKit, type SignatureData, type SignedIdentityData } from "@estoc/identity";
import { type Bytes, LinkValue, readObjectFitting, type SchemaObject, type TypedObject } from "@estoc/object";
import { type Collection, heldBlobs, NamedFunction, type Rows } from "@estoc/query";
import { type DataOf, link, schema } from "@estoc/schema";

const { signatures } = identityKit;

export const verifiedSignatureFields = {
  identifier: link(),
  signedIdentity: link<TypedObject<SignedIdentityData>>(),
  signature: link<TypedObject<SignatureData>>(),
  object: link(),
  key: link(),
};

export const verifiedSignatureSchema = schema("Verified Signature", verifiedSignatureFields);

export type VerifiedSignatureData = DataOf<typeof verifiedSignatureSchema>;

export const verifiedSignaturesOfObject = new NamedFunction(
  "a5f9b0eb-087f-49f4-80c1-861b9c69a100",
  "verified signatures",
  verifiedSignatureSchema,
  async function* (closure) {
    const object = await readObjectFitting(closure, closure.root.link, signatures.schema);
    if (object === undefined) return;
    const signature = await signatures.verify(object, closure);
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
export function verifiedSignaturesOver(links: Collection<Bytes<unknown>>): Rows<VerifiedSignatureData> {
  return links.rowsOfFunction(verifiedSignaturesOfObject);
}

export function verifiedSignaturesOf(
  schema: SchemaObject,
  links: Collection<Bytes<unknown>>,
): Rows<VerifiedSignatureData> {
  return verifiedSignaturesOver(
    links.rowsOf(signatures.schema).rowsJoinedAt("object", heldBlobs.rowsOf(schema)).linksAt("left"),
  );
}
