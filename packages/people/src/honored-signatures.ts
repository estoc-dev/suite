import type { UniformCollection } from "@estoc/collection";
import { identitySchema } from "@estoc/identity";
import { link, schema } from "@estoc/schema";
import { currentIdentityVersions } from "./identity-versions.ts";
import { type VerifiedSignatureData, verifiedSignatureSchema } from "./verified-signatures.ts";

const signerSchema = schema("Signer", { identifier: link(), key: link() });

const currentIdentities = currentIdentityVersions.linksAt("identity").rowsOf(identitySchema);

// why: the root of an identity is its identifier, so each signer holds the identifier it signs for.
const currentSigners = currentIdentities
  .rowsTaking(signerSchema)
  .field("identifier", "root")
  .field("key", "root")
  .rows()
  .union(
    currentIdentities
      .itemsAt("agents")
      .rowsTaking(signerSchema)
      .fieldAt("identifier", "row", "root")
      .field("key", "item")
      .rows(),
  );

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
  return verifiedSignatures
    .rowsJoinedWhere(currentSigners)
    .same("identifier", "identifier")
    .same("key", "key")
    .rows()
    .rowsTaking(verifiedSignatureSchema)
    .fieldAt("identifier", "left", "identifier")
    .fieldAt("signedIdentity", "left", "signedIdentity")
    .fieldAt("signature", "left", "signature")
    .fieldAt("object", "left", "object")
    .fieldAt("key", "left", "key")
    .rows();
}
