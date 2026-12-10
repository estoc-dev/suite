import type { UniformCollection } from "@estoc/collection";
import { currentIdentityVersions } from "./identity-versions.ts";
import { signaturesBySignersAmong, signatureWithIdentitySchema } from "./signers.ts";
import type { VerifiedSignatureData } from "./verified-signatures.ts";

/**
 * - must: in each row of `verifiedSignatures`, the fields that a Verified Signature holds are those of
 *   one row that the verified signatures give, as its identifier and key are not verified again.
 * - why: the identity version that a signature carries is not looked for among those of the source, so
 *   a signature is not refused for a blob of its closure that the source leaves unlisted. That version
 *   lists the key, so where the current version lists it too, a source that listed that version as well
 *   would honor the signature all the same.
 */
export function honoredSignaturesAmong(
  verifiedSignatures: UniformCollection<VerifiedSignatureData>,
): UniformCollection<VerifiedSignatureData> {
  return signaturesBySignersAmong(
    verifiedSignatures
      .rowsJoinedWhere(currentIdentityVersions)
      .same("identifier", "identifier")
      .rows()
      .rowsTaking(signatureWithIdentitySchema)
      .fieldAt("identifier", "left", "identifier")
      .fieldAt("signedIdentity", "left", "signedIdentity")
      .fieldAt("signature", "left", "signature")
      .fieldAt("object", "left", "object")
      .fieldAt("key", "left", "key")
      .fieldAt("identity", "right", "identity")
      .rows(),
  );
}
