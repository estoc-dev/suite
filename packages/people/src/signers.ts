import { identitySchema } from "@estoc/identity";
import type { DataObject, LinkItem, SchemaObject } from "@estoc/object";
import type { JoinedRowSchema, RowQuery } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { identityVersions } from "./identity-versions.ts";
import {
  type SchemaWithVerifiedSignature,
  verifiedSignatureFields,
  verifiedSignatureSchema,
} from "./verified-signatures.ts";

const signerSchema = schema("Signer", { identity: link(), key: link() });

const identitiesOfVersions = identityVersions.blobsLinkedAt("identity").rowsOf(identitySchema);

const signers = identitiesOfVersions
  .rowsTaking(signerSchema, (taking) => [taking.link("identity"), taking.field("key", "root")])
  .union(
    identitiesOfVersions
      .rowsUnnestedAt("agents")
      .rowsTaking(signerSchema, (taking) => [taking.field("identity", "row"), taking.field("key", "item")]),
  );

const signatureWithIdentitySchema = schema("Verified Signature With Identity", {
  ...verifiedSignatureFields,
  identity: link(),
});

export function signaturesBySignersAmong(
  signaturesWithIdentities: RowQuery<
    JoinedRowSchema<
      SchemaWithVerifiedSignature,
      DataObject<SchemaObject<{ readonly title: string; readonly fields: { readonly identity: LinkItem } }>>
    >
  >,
): RowQuery<typeof verifiedSignatureSchema> {
  return signaturesWithIdentities
    .rowsTaking(signatureWithIdentitySchema, (taking) => [
      taking.fieldAt("identifier", "left", "identifier"),
      taking.fieldAt("signedIdentity", "left", "signedIdentity"),
      taking.fieldAt("signature", "left", "signature"),
      taking.fieldAt("object", "left", "object"),
      taking.fieldAt("key", "left", "key"),
      taking.fieldAt("identity", "right", "identity"),
    ])
    .rowsJoinedWhere(signers, (sides) => [sides.same("identity", "identity"), sides.same("key", "key")])
    .rowsTaking(verifiedSignatureSchema, (taking) => [
      taking.fieldAt("identifier", "left", "identifier"),
      taking.fieldAt("signedIdentity", "left", "signedIdentity"),
      taking.fieldAt("signature", "left", "signature"),
      taking.fieldAt("object", "left", "object"),
      taking.fieldAt("key", "left", "key"),
    ]);
}
