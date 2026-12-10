import { heldBlobs, type UniformCollection } from "@estoc/collection";
import { identitySchema } from "@estoc/identity";
import { link, schema } from "@estoc/schema";
import { currentIdentityVersions } from "./identity-versions.ts";
import { type VerifiedSignatureData, verifiedSignatureSchema } from "./verified-signatures.ts";

const signerSchema = schema("Signer", { identity: link(), key: link() });

const signerOfIdentifierSchema = schema("Signer Of Identifier", { identifier: link(), key: link() });

const identities = heldBlobs.rowsOf(identitySchema);

const signersOfIdentities = identities
  .rowsTaking(signerSchema)
  .link("identity")
  .field("key", "root")
  .rows()
  .union(identities.itemsAt("agents").rowsTaking(signerSchema).field("identity", "row").field("key", "item").rows());

const currentSigners = currentIdentityVersions
  .rowsJoinedWhere(signersOfIdentities)
  .same("identity", "identity")
  .rows()
  .rowsTaking(signerOfIdentifierSchema)
  .fieldAt("identifier", "left", "identifier")
  .fieldAt("key", "right", "key")
  .rows();

/**
 * - must: `verifiedSignatures` are the rows that the verified signatures give, or rows taken of them,
 *   as the identifier and the key that each holds are not verified again.
 * - why: the identity version that a signature carries is not looked for among those held, as it is
 *   in the closure of the signature, which the store holds with it.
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
