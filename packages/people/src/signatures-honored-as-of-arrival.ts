import { identityKit } from "@estoc/identity";
import { type LinkValue, readObjectFitting } from "@estoc/object";
import { link, optional, schema, unixMilliseconds } from "@estoc/schema";
import {
  type ArrivalData,
  arrivalSchema,
  type Index,
  indexOver,
  memberObjectOf,
  NamedFunction,
  readGroupOfRows,
  type UniformCollection,
} from "@estoc/store";
import { countingVersionsAmong, type IdentityVersionData, identityVersions, isHonored } from "./identity-versions.ts";
import { type VerifiedSignatureData, verifiedSignatureRowsOf, verifiedSignatureSchema } from "./verified-signatures.ts";

const { signatures, signedIdentities } = identityKit;

const rowOfObjectSchema = schema("Row Of Object", { object: link(), row: link() });

/** `row` is a verified signature or an identity version, and `arrivedAt` is the `at` of the arrival of what it is of. */
const rowWithArrivalSchema = schema("Row With Arrival", {
  identifier: link(),
  row: link(),
  arrivedAt: optional(unixMilliseconds()),
});

const arrival = memberObjectOf(arrivalSchema);
const identityVersion = memberObjectOf(identityVersions.rowSchema);
const verifiedSignature = memberObjectOf(verifiedSignatureSchema);

export const rowsWithArrivalOfObject = new NamedFunction(
  "fe62414c-0b7e-469c-878d-0456f16adba8",
  "verified signatures and identity versions with when each came",
  rowWithArrivalSchema,
  async function* ({ link }, reader) {
    const { rows } = await readGroupOfRows(reader, link, rowOfObjectSchema);
    let arrivedAt: number | undefined;
    const rowsOfIdentifiers: { readonly identifier: LinkValue<unknown>; readonly row: LinkValue<unknown> }[] = [];
    for (const { data } of rows) {
      const { row } = data;
      const arrivalOfObject = await readObjectFitting(reader, row.link, arrivalSchema);
      if (arrivalOfObject !== undefined) arrivedAt = arrivalOfObject.data.at;
      const rowOfIdentifier =
        (await readObjectFitting(reader, row.link, identityVersions.rowSchema)) ??
        (await readObjectFitting(reader, row.link, verifiedSignatureSchema));
      if (rowOfIdentifier !== undefined) rowsOfIdentifiers.push({ identifier: rowOfIdentifier.data.identifier, row });
    }
    for (const rowOfIdentifier of rowsOfIdentifiers) {
      yield arrivedAt === undefined ? rowOfIdentifier : { ...rowOfIdentifier, arrivedAt };
    }
  },
);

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
    const countingVersions = countingVersionsAmong(versions.map(({ version }) => version));
    for (const { row, arrivedAt } of verifiedSignatures) {
      const heldThen = versions.filter(
        (held) => arrivedAt === undefined || held.arrivedAt === undefined || held.arrivedAt <= arrivedAt,
      );
      // The counting identity versions of now do not tell which was current then: a crisis that
      // came since cuts ones that counted then.
      const currentThen = countingVersionsAmong(heldThen.map(({ version }) => version)).at(-1);
      if (currentThen === undefined) continue;
      const signature = await signatures.read(row.signature.link, reader);
      const currentIdentityVersion = await signedIdentities.read(currentThen.signedIdentity.link, reader);
      if (isHonored(signature, countingVersions, currentIdentityVersion)) yield row;
    }
  },
);

/**
 * The verified signatures in the rows of `verifiedSignatures` that are honored as of when each
 * came: the identity version one carries counts by the identity versions the store holds now, and
 * the current among those it held when the signature came lists the key.
 * - `earliestArrivals` hold one row of each object, as those of `earliestArrivalsOf` do.
 * - An identity version that `earliestArrivals` give no time for counts as come before any
 *   signature, and a signature they give no time for is honored as one that comes in now.
 */
export function signaturesHonoredAsOfArrivalAmong(
  verifiedSignatures: UniformCollection<VerifiedSignatureData>,
  earliestArrivals: UniformCollection<ArrivalData>,
): Index<VerifiedSignatureData> {
  const givenArrival = memberObjectOf(earliestArrivals.rowSchema);
  const arrivals = earliestArrivals.rowsTaking(arrivalSchema, {
    object: givenArrival.field("object"),
    at: givenArrival.field("at"),
  });
  const rowsOfObjects = arrivals
    .rowsTaking(rowOfObjectSchema, { object: arrival.field("object"), row: arrival.link })
    .union(
      identityVersions.rowsTaking(rowOfObjectSchema, {
        object: identityVersion.field("signedIdentity"),
        row: identityVersion.link,
      }),
    )
    .union(
      verifiedSignatureRowsOf(verifiedSignatures).rowsTaking(rowOfObjectSchema, {
        object: verifiedSignature.field("signature"),
        row: verifiedSignature.link,
      }),
    );
  const rowsWithArrival = indexOver(rowsOfObjects.groupedBy("object"), rowsWithArrivalOfObject);
  return indexOver(rowsWithArrival.groupedBy("identifier"), signaturesHonoredAsOfArrivalOfIdentifier);
}
