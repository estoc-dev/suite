import { identityKit, signatureSchema } from "@estoc/identity";
import { type DataObject, encodeObject } from "@estoc/object";
import { heldBlobs, type RowQuery, roots, rowType } from "@estoc/query";
import { boolean, link, schema } from "@estoc/schema";
import { commitServiceOver, type Service } from "@estoc/task";

/**
 * why: it does not say which code verified. Where that code comes to answer otherwise of some Signature, a schema of
 * another link leaves every Signature unanswered, and each is verified again.
 */
export const signatureVerificationSchema = schema("Signature Verification", {
  signature: link<DataObject<typeof signatureSchema>>(),
  isVerified: boolean(),
});

/** why: read of the roots, as a stranger may send a Signature Verification of a Signature that does not verify. */
export const recordedSignatureVerifications: RowQuery<typeof signatureVerificationSchema> =
  roots.rowsOf(signatureVerificationSchema);

const signatureLinks = heldBlobs.rowsOf(signatureSchema).linkRows();

export const unansweredSignatures = signatureLinks
  .rowsLeftJoinedWhere(recordedSignatureVerifications, (sides) => [sides.same("link", "signature")])
  .rowsLacking("right")
  .collectionLinkedAt("left", signatureLinks.memberType)
  .collectionLinkedAt("link", rowType(signatureSchema));

/** why: it throws where it does not read the key, and does not answer `false`, as a later program may read that key. */
async function verifySignature(signature: DataObject<typeof signatureSchema>) {
  const { identity: identityLink, object, signature: bytes } = signature.data;
  const identity = await identityKit.identities.read(await signature.readLinkedObject(identityLink.link));
  return encodeObject(signatureVerificationSchema, { signature, isVerified: identity.hasSigned(object.link, bytes) });
}

export const signatureVerificationService: Service = commitServiceOver(unansweredSignatures, verifySignature);
