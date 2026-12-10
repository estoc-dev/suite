import { type Index, NamedFunction, readGroupOfRows, type UniformCollection } from "@estoc/collection";
import { identityKit } from "@estoc/identity";
import { readObjectFitting } from "@estoc/object";
import { link, optional, schema, unixMilliseconds } from "@estoc/schema";
import { earliestArrivals } from "@estoc/task";
import { type IdentityVersionData, identityVersions, isHonored } from "./identity-versions.ts";
import { type VerifiedSignatureData, verifiedSignatureRowsOf, verifiedSignatureSchema } from "./verified-signatures.ts";

const { signatures } = identityKit;

const rowOfIdentifierSchema = schema("Row Of Identifier", { identifier: link(), object: link(), row: link() });

const rowWithArrivalSchema = schema("Row With Arrival", {
  identifier: link(),
  row: link(),
  arrivedAt: optional(unixMilliseconds()),
});

export const signaturesHonoredAsOfArrivalOfIdentifier = new NamedFunction(
  "20fe51b5-1c82-4c35-99f0-419653bbe0ea",
  "signatures of an identifier that are honored as of when each came",
  verifiedSignatureSchema,
  async function* ({ link }, reader) {
    const { rows } = await readGroupOfRows(reader, link, rowWithArrivalSchema);
    const versions: { readonly version: IdentityVersionData; readonly arrivedAt: number | undefined }[] = [];
    const verifiedSignatures: { readonly row: VerifiedSignatureData; readonly arrivedAt: number | undefined }[] = [];
    for (const { data } of rows) {
      const { arrivedAt } = data;
      const version = await readObjectFitting(reader, data.row.link, identityVersions.rowSchema);
      if (version !== undefined) versions.push({ version: version.data, arrivedAt });
      const verified = await readObjectFitting(reader, data.row.link, verifiedSignatureSchema);
      if (verified !== undefined) verifiedSignatures.push({ row: verified.data, arrivedAt });
    }
    for (const { row, arrivedAt } of verifiedSignatures) {
      const versionsHeldThen = versions
        .filter((held) => arrivedAt === undefined || held.arrivedAt === undefined || held.arrivedAt <= arrivedAt)
        .map(({ version }) => version);
      const signature = await signatures.read(row.signature.link, reader);
      if (await isHonored(signature, versionsHeldThen, reader)) yield row;
    }
  },
);

export function signaturesHonoredAsOfArrivalAmong(
  verifiedSignatures: UniformCollection<VerifiedSignatureData>,
): Index<VerifiedSignatureData> {
  const rowsOfIdentifiers = identityVersions
    .rowsTaking(rowOfIdentifierSchema)
    .field("identifier", "identifier")
    .field("object", "signedIdentity")
    .link("row")
    .rows()
    .union(
      verifiedSignatureRowsOf(verifiedSignatures)
        .rowsTaking(rowOfIdentifierSchema)
        .field("identifier", "identifier")
        .field("object", "signature")
        .link("row")
        .rows(),
    );
  const rowsWithArrival = rowsOfIdentifiers
    .rowsJoinedIfAnyWhere(earliestArrivals)
    .same("object", "object")
    .rows()
    .rowsTaking(rowWithArrivalSchema)
    .fieldAt("identifier", "left", "identifier")
    .fieldAt("row", "left", "row")
    .fieldAt("arrivedAt", "right", "at")
    .rows();
  return rowsWithArrival.groupedBy("identifier").rowsOfFunction(signaturesHonoredAsOfArrivalOfIdentifier);
}
