import { arrivals, type RowQuery } from "@estoc/query";
import { link, schema, unixMilliseconds } from "@estoc/schema";
import { currentVersionFirst, identityVersions } from "./identity-versions.ts";
import { type SchemaWithVerifiedSignature, verifiedSignatureSchema } from "./verified-signatures.ts";

const identityVersionWithArrivalSchema = schema("Identity Version With Arrival", {
  identifier: link(),
  at: unixMilliseconds(),
  signedIdentity: link(),
  arrivedAt: unixMilliseconds(),
});

const identityVersionsWithArrival = identityVersions
  .rowsJoinedWhere(arrivals, (sides) => [sides.same("signedIdentity", "object")])
  .rowsTaking(identityVersionWithArrivalSchema, (taking) => [
    taking.fieldAt("identifier", "left", "identifier"),
    taking.fieldAt("at", "left", "at"),
    taking.fieldAt("signedIdentity", "left", "signedIdentity"),
    taking.fieldAt("arrivedAt", "right", "at"),
  ]);

const signatureWithArrivalSchema = schema("Signature With Arrival", {
  identifier: link(),
  signature: link(),
  arrivedAt: unixMilliseconds(),
});

const signatureWithIdentityVersionSchema = schema("Signature With Identity Version", {
  signature: link(),
  signatureArrivedAt: unixMilliseconds(),
  at: unixMilliseconds(),
  signedIdentity: link(),
  versionArrivedAt: unixMilliseconds(),
});

/**
 * must: in each row of `verifiedSignatures`, the fields that a Verified Signature holds are those of one
 * row that the verified signatures give, as its identifier is not verified again.
 */
export function signaturesHonoredAsOfArrivalAmong(
  verifiedSignatures: RowQuery<SchemaWithVerifiedSignature>,
): RowQuery<typeof verifiedSignatureSchema> {
  const pairs = verifiedSignatures
    .rowsJoinedWhere(arrivals, (sides) => [sides.same("signature", "object")])
    .rowsTaking(signatureWithArrivalSchema, (taking) => [
      taking.fieldAt("identifier", "left", "identifier"),
      taking.fieldAt("signature", "left", "signature"),
      taking.fieldAt("arrivedAt", "right", "at"),
    ])
    .rowsJoinedWhere(identityVersionsWithArrival, (sides) => [sides.same("identifier", "identifier")])
    .rowsTaking(signatureWithIdentityVersionSchema, (taking) => [
      taking.fieldAt("signature", "left", "signature"),
      taking.fieldAt("signatureArrivedAt", "left", "arrivedAt"),
      taking.fieldAt("at", "right", "at"),
      taking.fieldAt("signedIdentity", "right", "signedIdentity"),
      taking.fieldAt("versionArrivedAt", "right", "arrivedAt"),
    ]);
  const versionsHeldThen = pairs.rowsAtMost("versionArrivedAt", "signatureArrivedAt");
  const currentVersionsThen = versionsHeldThen.groupedBy("signature").rowsOfEachGroup((versions) =>
    versions
      .orderedBy(...currentVersionFirst)
      .rowsWithin("index", 0, 1)
      .collectionLinkedAt("row", versions.memberType),
  );
  return verifiedSignatures
    .rowsJoinedWhere(currentVersionsThen, (sides) => [sides.same("signature", "signature")])
    .rowsTaking(verifiedSignatureSchema, (taking) => [
      taking.fieldAt("identifier", "left", "identifier"),
      taking.fieldAt("signedIdentity", "left", "signedIdentity"),
      taking.fieldAt("signature", "left", "signature"),
      taking.fieldAt("object", "left", "object"),
    ]);
}
