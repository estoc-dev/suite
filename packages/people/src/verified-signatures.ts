import {
  anyMemberObject,
  type Collection,
  type Index,
  indexOver,
  linkedBlob,
  memberObjectOf,
  NamedFunction,
  type UniformCollection,
} from "@estoc/collection";
import { identityKit, type SignatureData, type SignedIdentityData } from "@estoc/identity";
import { type EncodedObject, LinkValue, readObjectFitting, type Schema } from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";

const { signatures } = identityKit;

export const verifiedSignatureSchema = schema("Verified Signature", {
  identifier: link(),
  signedIdentity: link<EncodedObject<SignedIdentityData>>(),
  signature: link<EncodedObject<SignatureData>>(),
  object: link(),
});

export type VerifiedSignatureData = DataOf<typeof verifiedSignatureSchema>;

export const verifiedSignaturesOfBlob = new NamedFunction(
  "a5f9b0eb-087f-49f4-80c1-861b9c69a100",
  "verified signatures",
  verifiedSignatureSchema,
  async function* ({ link }, reader) {
    const object = await readObjectFitting(reader, link, signatures.schema);
    if (object === undefined) return;
    const signature = await signatures.verify(object, reader);
    yield {
      identifier: new LinkValue(signature.signedIdentity.identity.identifier),
      signedIdentity: new LinkValue(signature.signedIdentity.link),
      signature: new LinkValue(signature.link),
      object: new LinkValue(signature.object),
    };
  },
);

/**
 * must: a row says nothing of whether the signature is honored, which depends on the identity
 * versions a reader has seen; the reader checks that apart.
 */
export function verifiedSignaturesOver(collection: Collection): Index<VerifiedSignatureData> {
  return indexOver(collection, verifiedSignaturesOfBlob);
}

/**
 * why: what reads a group tells the rows of one index from those of another by the schema of each,
 * and rows that hold more than a verified signature, as joined ones do, are of another schema.
 */
export function verifiedSignatureRowsOf(rows: UniformCollection<VerifiedSignatureData>): Index<VerifiedSignatureData> {
  const row = memberObjectOf(rows.rowSchema);
  return rows.rowsTaking(verifiedSignatureSchema, {
    identifier: row.field("identifier"),
    signedIdentity: row.field("signedIdentity"),
    signature: row.field("signature"),
    object: row.field("object"),
  });
}

const signature = memberObjectOf(signatures.schema);
const signedObjectSchema = schema("Signed Object", { signature: link(), object: link() });
const namedSchemaSchema = schema("Named Schema", { schema: link<Schema>() });

/**
 * why: a Signature that signs anything but an object that names `schema` is left out before it is
 * verified, so the index does not fail on one that would not verify.
 */
export function verifiedSignaturesOf(schema: Schema, collection: Collection): Index<VerifiedSignatureData> {
  return verifiedSignaturesOver(
    collection
      .rowsTaking(signedObjectSchema, { signature: signature.link, object: signature.field("object") })
      .rowsJoinedAt("object", linkedBlob.rowsTaking(namedSchemaSchema, { schema: anyMemberObject.schema }))
      .rowsWhere("schema", new LinkValue(schema.link))
      .linksAt("signature"),
  );
}
