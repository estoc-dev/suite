import type { EntryData, UniformCollection } from "@estoc/collection";
import { identitySchema } from "@estoc/identity";
import type { EncodedObject, LinkValue } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { identityVersions } from "./identity-versions.ts";
import { type VerifiedSignatureData, verifiedSignatureFields, verifiedSignatureSchema } from "./verified-signatures.ts";

const signerSchema = schema("Signer", { identity: link(), key: link() });

const identitiesOfVersions = identityVersions.linksAt("identity").rowsOf(identitySchema);

const signers = identitiesOfVersions
  .rowsTaking(signerSchema)
  .link("identity")
  .field("key", "root")
  .rows()
  .union(
    identitiesOfVersions
      .itemsAt("agents")
      .rowsTaking(signerSchema)
      .field("identity", "row")
      .field("key", "item")
      .rows(),
  );

const signatureWithIdentitySchema = schema("Verified Signature With Identity", {
  ...verifiedSignatureFields,
  identity: link(),
});

export function signaturesBySignersAmong(
  signaturesWithIdentities: UniformCollection<
    EntryData<VerifiedSignatureData, EncodedObject<{ readonly identity: LinkValue<unknown> }>>
  >,
): UniformCollection<VerifiedSignatureData> {
  return signaturesWithIdentities
    .rowsTaking(signatureWithIdentitySchema)
    .fieldAt("identifier", "left", "identifier")
    .fieldAt("signedIdentity", "left", "signedIdentity")
    .fieldAt("signature", "left", "signature")
    .fieldAt("object", "left", "object")
    .fieldAt("key", "left", "key")
    .fieldAt("identity", "right", "identity")
    .rows()
    .rowsJoinedWhere(signers)
    .same("identity", "identity")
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
