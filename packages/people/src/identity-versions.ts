import { identityKit, type SignedIdentity } from "@estoc/identity";
import { type DataOf, type DataWithTargetsOf, objectFitting } from "@estoc/object";
import { heldBlobs, NamedFunction, type Query, type RowQuery } from "@estoc/query";
import { link, schema, unixMilliseconds } from "@estoc/schema";

const { signedIdentities } = identityKit;

export const identityVersionSchema = schema("Identity Version", {
  identifier: link(),
  at: unixMilliseconds(),
  signedIdentity: link(),
  identity: link(),
});

export type IdentityVersionData = DataOf<typeof identityVersionSchema>;

export const identityVersionsOfObject = new NamedFunction(
  "4b64b56f-f941-4bc1-9735-025dd965922f",
  "identity versions",
  identityVersionSchema,
  async function* (object) {
    const signedIdentity = objectFitting(object, signedIdentities.schema);
    if (signedIdentity !== undefined) yield identityVersionOf(await signedIdentities.verify(signedIdentity));
  },
);

export function identityVersionsOver(blobs: Query): RowQuery<typeof identityVersionSchema> {
  return blobs.rowsOfFunction(identityVersionsOfObject);
}

/** why: over every blob held, as a store takes in identity versions from anyone it corresponds with. */
export const identityVersions = identityVersionsOver(heldBlobs);

export function identityVersionOf({
  identity,
  object,
}: SignedIdentity): DataWithTargetsOf<typeof identityVersionSchema> {
  return {
    identifier: identity.root.object,
    at: identity.at,
    signedIdentity: object,
    identity: identity.object,
  };
}
