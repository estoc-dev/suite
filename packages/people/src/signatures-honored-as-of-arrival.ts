import type { UniformCollection } from "@estoc/collection";
import { link, optional, schema, unixMilliseconds } from "@estoc/schema";
import { earliestArrivals } from "@estoc/task";
import { currentVersionFirst, identityVersions } from "./identity-versions.ts";
import { signaturesBySignersAmong, signatureWithIdentitySchema } from "./signers.ts";
import type { VerifiedSignatureData } from "./verified-signatures.ts";

const identityVersionWithArrivalSchema = schema("Identity Version With Arrival", {
  identifier: link(),
  at: unixMilliseconds(),
  signedIdentity: link(),
  identity: link(),
  arrivedAt: optional(unixMilliseconds()),
});

const identityVersionsWithArrival = identityVersions
  .rowsLeftJoinedWhere(earliestArrivals)
  .same("signedIdentity", "object")
  .rows()
  .rowsTaking(identityVersionWithArrivalSchema)
  .fieldAt("identifier", "left", "identifier")
  .fieldAt("at", "left", "at")
  .fieldAt("signedIdentity", "left", "signedIdentity")
  .fieldAt("identity", "left", "identity")
  .fieldAt("arrivedAt", "right", "at")
  .rows();

const signatureWithArrivalSchema = schema("Signature With Arrival", {
  identifier: link(),
  signature: link(),
  arrivedAt: optional(unixMilliseconds()),
});

const signatureWithIdentityVersionSchema = schema("Signature With Identity Version", {
  signature: link(),
  signatureArrivedAt: optional(unixMilliseconds()),
  at: unixMilliseconds(),
  signedIdentity: link(),
  identity: link(),
  versionArrivedAt: optional(unixMilliseconds()),
});

/**
 * must: in each row of `verifiedSignatures`, the fields that a Verified Signature holds are those of one
 * row that the verified signatures give, as its identifier and key are not verified again.
 */
export function signaturesHonoredAsOfArrivalAmong(
  verifiedSignatures: UniformCollection<VerifiedSignatureData>,
): UniformCollection<VerifiedSignatureData> {
  const pairs = verifiedSignatures
    .rowsLeftJoinedWhere(earliestArrivals)
    .same("signature", "object")
    .rows()
    .rowsTaking(signatureWithArrivalSchema)
    .fieldAt("identifier", "left", "identifier")
    .fieldAt("signature", "left", "signature")
    .fieldAt("arrivedAt", "right", "at")
    .rows()
    .rowsJoinedWhere(identityVersionsWithArrival)
    .same("identifier", "identifier")
    .rows()
    .rowsTaking(signatureWithIdentityVersionSchema)
    .fieldAt("signature", "left", "signature")
    .fieldAt("signatureArrivedAt", "left", "arrivedAt")
    .fieldAt("at", "right", "at")
    .fieldAt("signedIdentity", "right", "signedIdentity")
    .fieldAt("identity", "right", "identity")
    .fieldAt("versionArrivedAt", "right", "arrivedAt")
    .rows();
  const versionsHeldThen = pairs
    .rowsAtMost("versionArrivedAt", "signatureArrivedAt")
    .union(pairs.rowsLacking("versionArrivedAt"), pairs.rowsLacking("signatureArrivedAt"));
  const currentVersionsThen = versionsHeldThen.groupedBy("signature").rowsOfEachGroup((versions) =>
    versions
      .orderedBy(...currentVersionFirst)
      .rowsWithin("index", 0, 1)
      .linksAt("row")
      .rowsOf(signatureWithIdentityVersionSchema),
  );
  return signaturesBySignersAmong(
    verifiedSignatures
      .rowsJoinedWhere(currentVersionsThen)
      .same("signature", "signature")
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
