import { identityKit, type SignedIdentity } from "@estoc/identity";
import { type DataOf, type Link, objectFitting, Reference, readObject } from "@estoc/object";
import { descending, heldBlobs, NamedFunction, type Query, type RowQuery } from "@estoc/query";
import { link, schema, unixMilliseconds } from "@estoc/schema";
import type { Reading } from "@estoc/task";
import type { People, Person } from "./person.ts";

const { signedIdentities } = identityKit;

export const identityVersionSchema = schema("Identity Version", {
  identifier: link(),
  at: unixMilliseconds(),
  signedIdentity: link(),
  identity: link(),
});

export type IdentityVersionData = DataOf<typeof identityVersionSchema>;

export const identityVersionsOfObject = new NamedFunction(
  "ab3c3343-0af9-404f-86f9-e4f5b33e46df",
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

/**
 * why: over every blob held, as a store takes in identity versions from anyone it corresponds with;
 * one that its root signed gives a row whether or not a signature that carries it is honored.
 */
export const identityVersions = identityVersionsOver(heldBlobs);

/**
 * - why: by the link of the signed identity after `at`, as a root that signs one identity twice with a
 *   signer that signs with randomness makes two identity versions at one `at`, and the links break the tie.
 * - must: a queryable that orders rows by this orders `at` in the order of the numbers, and the signed
 *   identity in the order of the string of its link.
 */
export const currentVersionFirst = [descending("at"), descending("signedIdentity")] as const;

export const currentIdentityVersions: RowQuery<typeof identityVersionSchema> = identityVersions
  .groupedBy("identifier")
  .rowsOfEachGroup((versions) =>
    versions
      .orderedBy(...currentVersionFirst)
      .rowsWithin("index", 0, 1)
      .collectionLinkedAt("row", versions.memberType),
  );

export function identityVersionOf({ identity, object }: SignedIdentity): IdentityVersionData {
  return {
    identifier: Reference.fromBlob(identity.root.object),
    at: identity.at,
    signedIdentity: Reference.fromBlob(object),
    identity: Reference.fromBlob(identity.object),
  };
}

export function peopleIn(reading: Reading): People {
  const personIdentifiedBy = async (identifier: Link<unknown>): Promise<Person | undefined> => {
    const versions = await (
      await reading.rowsOf(currentIdentityVersions.rowsWhere("identifier", identifier))
    ).readRoots();
    const [current] = versions.members.values();
    if (current === undefined) return undefined;
    return {
      identifier,
      current: async () => signedIdentities.read(await readObject(current.data.signedIdentity)),
      hasSigned: (signature) => signature.signedIdentity.identity.identifier === identifier,
    };
  };
  return {
    personIdentifiedBy,
    currentIdentityVersionOf: async (identifier) => {
      const person = await personIdentifiedBy(identifier);
      if (person === undefined) throw new Error(`the reader holds no identity version of ${identifier}`);
      return person.current();
    },
    honors: async ({ key, signedIdentity }) => {
      const person = await personIdentifiedBy(signedIdentity.identity.identifier);
      return person !== undefined && (await person.current()).identity.hasSigner(key);
    },
  };
}
