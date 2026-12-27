import type { RowQuery } from "@estoc/query";
import { currentIdentityVersions } from "./identity-versions.ts";
import { signaturesBySignersAmong } from "./signers.ts";
import type { SchemaWithVerifiedSignature, verifiedSignatureSchema } from "./verified-signatures.ts";

/**
 * - must: in each row of `verifiedSignatures`, the fields that a Verified Signature holds are those of
 *   one row that the verified signatures give, as its identifier and key are not verified again.
 * - why: the identity version that a signature carries is not looked for among those of the source, so
 *   a signature is not refused for a blob of its closure that the source leaves unlisted. That version
 *   lists the key, so where the current version lists it too, a source that listed that version as well
 *   would honor the signature all the same.
 */
export function honoredSignaturesAmong(
  verifiedSignatures: RowQuery<SchemaWithVerifiedSignature>,
): RowQuery<typeof verifiedSignatureSchema> {
  return signaturesBySignersAmong(
    verifiedSignatures.rowsJoinedWhere(currentIdentityVersions, (sides) => [sides.same("identifier", "identifier")]),
  );
}
