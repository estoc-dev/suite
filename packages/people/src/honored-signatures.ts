import {
  type Index,
  indexOver,
  memberObjectOf,
  NamedFunction,
  readGroupOfRows,
  type UniformCollection,
} from "@estoc/collection";
import { identityKit } from "@estoc/identity";
import { readObjectFitting } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { type IdentityVersionData, identityVersions, isHonored } from "./identity-versions.ts";
import { type VerifiedSignatureData, verifiedSignatureRowsOf, verifiedSignatureSchema } from "./verified-signatures.ts";

const { signatures } = identityKit;

const rowOfIdentifierSchema = schema("Row Of Identifier", { identifier: link(), row: link() });

const identityVersion = memberObjectOf(identityVersions.rowSchema);
const verifiedSignature = memberObjectOf(verifiedSignatureSchema);

export const honoredSignaturesOfIdentifier = new NamedFunction(
  "2a99d50e-8796-4c1f-8d35-9d7d3f180d17",
  "honored signatures of an identifier",
  verifiedSignatureSchema,
  async function* ({ link }, reader) {
    const { rows } = await readGroupOfRows(reader, link, rowOfIdentifierSchema);
    const heldVersions: IdentityVersionData[] = [];
    const verifiedSignatures: VerifiedSignatureData[] = [];
    for (const { data } of rows) {
      const version = await readObjectFitting(reader, data.row.link, identityVersions.rowSchema);
      if (version !== undefined) heldVersions.push(version.data);
      const verified = await readObjectFitting(reader, data.row.link, verifiedSignatureSchema);
      if (verified !== undefined) verifiedSignatures.push(verified.data);
    }
    for (const row of verifiedSignatures) {
      const signature = await signatures.read(row.signature.link, reader);
      if (await isHonored(signature, heldVersions, reader)) yield row;
    }
  },
);

export function honoredSignaturesAmong(
  verifiedSignatures: UniformCollection<VerifiedSignatureData>,
): Index<VerifiedSignatureData> {
  const versionsByIdentifier = identityVersions.rowsTaking(rowOfIdentifierSchema, {
    identifier: identityVersion.field("identifier"),
    row: identityVersion.link,
  });
  const verifiedSignaturesByIdentifier = verifiedSignatureRowsOf(verifiedSignatures).rowsTaking(rowOfIdentifierSchema, {
    identifier: verifiedSignature.field("identifier"),
    row: verifiedSignature.link,
  });
  return indexOver(
    versionsByIdentifier.union(verifiedSignaturesByIdentifier).groupedBy("identifier"),
    honoredSignaturesOfIdentifier,
  );
}
