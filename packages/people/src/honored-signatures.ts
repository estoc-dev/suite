import type { RowQuery } from "@estoc/query";
import { currentIdentityVersions } from "./identity-versions.ts";
import { type SchemaWithVerifiedSignature, verifiedSignatureSchema } from "./verified-signatures.ts";

/**
 * - must: in each row of `verifiedSignatures`, the fields that a Verified Signature holds are those of
 *   one row that the verified signatures give, as its identifier is not verified again.
 * - why: the identity version that a signature carries is not looked for among those of the source, so
 *   a signature is not refused for a blob of its closure that the source leaves unlisted.
 */
export function honoredSignaturesAmong(
  verifiedSignatures: RowQuery<SchemaWithVerifiedSignature>,
): RowQuery<typeof verifiedSignatureSchema> {
  return verifiedSignatures
    .rowsJoinedWhere(currentIdentityVersions, (sides) => [sides.same("identifier", "identifier")])
    .rowsTaking(verifiedSignatureSchema, (taking) => [
      taking.fieldAt("identifier", "left", "identifier"),
      taking.fieldAt("signedIdentity", "left", "signedIdentity"),
      taking.fieldAt("signature", "left", "signature"),
      taking.fieldAt("object", "left", "object"),
    ]);
}
