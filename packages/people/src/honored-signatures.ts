import { identityKit } from "@estoc/identity";
import { readObjectFitting } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import {
  type Index,
  indexOver,
  memberObjectOf,
  NamedFunction,
  readGroupOfRows,
  type UniformCollection,
} from "@estoc/store";
import {
  type CountingIdentityVersionData,
  countingIdentityVersions,
  currentAmong,
  isHonored,
} from "./identity-versions.ts";
import { type VerifiedSignatureData, verifiedSignatureSchema } from "./verified-signatures.ts";

const { signatures, signedIdentities } = identityKit;

const rowOfIdentifierSchema = schema("Row Of Identifier", { identifier: link(), row: link() });

const countingIdentityVersion = memberObjectOf(countingIdentityVersions.rowSchema);
const verifiedSignature = memberObjectOf(verifiedSignatureSchema);

export const honoredSignaturesOfIdentifier = new NamedFunction(
  "2a99d50e-8796-4c1f-8d35-9d7d3f180d17",
  "honored signatures of an identifier",
  verifiedSignatureSchema,
  async function* ({ link }, reader) {
    const { rows } = await readGroupOfRows(reader, link, rowOfIdentifierSchema);
    const countingVersions: CountingIdentityVersionData[] = [];
    const verifiedSignatures: VerifiedSignatureData[] = [];
    for (const { data } of rows) {
      const countingVersion = await readObjectFitting(reader, data.row.link, countingIdentityVersions.rowSchema);
      if (countingVersion !== undefined) countingVersions.push(countingVersion.data);
      const verified = await readObjectFitting(reader, data.row.link, verifiedSignatureSchema);
      if (verified !== undefined) verifiedSignatures.push(verified.data);
    }
    const current = currentAmong(countingVersions);
    if (current === undefined) return;
    const currentIdentityVersion = await signedIdentities.read(current, reader);
    for (const row of verifiedSignatures) {
      const signature = await signatures.read(row.signature.link, reader);
      if (isHonored(signature, countingVersions, currentIdentityVersion)) yield row;
    }
  },
);

/**
 * The verified signatures in the rows of `verifiedSignatures` that `People.honors` honors by the
 * identity versions among the same blobs, and not as of when each came. A row goes out when an
 * identity version that comes to the store takes its key out or cuts the one it carries.
 */
export function honoredSignaturesAmong(
  verifiedSignatures: UniformCollection<VerifiedSignatureData>,
): Index<VerifiedSignatureData> {
  // What reads a group tells a verified signature from a counting identity version by the schema of
  // the row, and rows that hold more than a verified signature, as joined ones do, are of another.
  const givenRow = memberObjectOf(verifiedSignatures.rowSchema);
  const verifiedSignatureRows = verifiedSignatures.rowsTaking(verifiedSignatureSchema, {
    identifier: givenRow.field("identifier"),
    signature: givenRow.field("signature"),
    object: givenRow.field("object"),
  });
  const countingVersionsByIdentifier = countingIdentityVersions.rowsTaking(rowOfIdentifierSchema, {
    identifier: countingIdentityVersion.field("identifier"),
    row: countingIdentityVersion.link,
  });
  const verifiedSignaturesByIdentifier = verifiedSignatureRows.rowsTaking(rowOfIdentifierSchema, {
    identifier: verifiedSignature.field("identifier"),
    row: verifiedSignature.link,
  });
  return indexOver(
    countingVersionsByIdentifier.union(verifiedSignaturesByIdentifier).groupedBy("identifier"),
    honoredSignaturesOfIdentifier,
  );
}
