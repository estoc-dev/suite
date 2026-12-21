import { identityKit, type Signature, type SignedIdentity } from "@estoc/identity";
import { type DataOf, type Link, objectFitting, Reference } from "@estoc/object";
import { type Blobs, descending, heldBlobs, NamedFunction, type Rows } from "@estoc/query";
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

export function identityVersionsOver(blobs: Blobs): Rows<typeof identityVersionSchema> {
  return blobs.rowsOfFunction(identityVersionsOfObject);
}

/**
 * why: over every blob held, as a store takes in identity versions from anyone it corresponds with;
 * one that its root signed gives a row whether or not a signature that carries it is honored.
 */
export const identityVersions = identityVersionsOver(heldBlobs);

/**
 * - why: by the link of the signed identity after `at`, as `compareIdentityVersions` orders them, so the
 *   version that comes first in this order is the one `peopleIn` takes for the current one.
 * - must: a queryable that orders rows by this orders `at` in the order of the numbers, and the signed
 *   identity in the order of the string of its link.
 */
export const currentVersionFirst = [descending("at"), descending("signedIdentity")] as const;

export const currentIdentityVersions: Rows<typeof identityVersionSchema> = identityVersions
  .groupedBy("identifier")
  .rowsOfEachGroup((versions) =>
    versions
      .orderedBy(...currentVersionFirst)
      .rowsWithin("index", 0, 1)
      .collectionLinkedAt("row"),
  );

export function identityVersionOf({ identity, object }: SignedIdentity): IdentityVersionData {
  return {
    identifier: Reference.fromBlob(identity.root.object),
    at: identity.at,
    signedIdentity: Reference.fromBlob(object),
    identity: Reference.fromBlob(identity.object),
  };
}

function currentAmong(heldVersions: readonly IdentityVersionData[]): IdentityVersionData | undefined {
  return [...heldVersions].sort(compareIdentityVersions).at(-1);
}

async function isHonored(
  { key }: Signature,
  heldVersions: readonly IdentityVersionData[],
  reading: Reading,
): Promise<boolean> {
  const current = currentAmong(heldVersions);
  if (current === undefined) return false;
  const { identity } = await signedIdentities.read(await reading.readObject(current.signedIdentity.link));
  return identity.hasSigner(key);
}

export function peopleIn(reading: Reading): People {
  const read = async (link: Link<unknown>) => signedIdentities.read(await reading.readObject(link));
  const heldVersionsOf = async (identifier: Link<unknown>) => {
    const ofIdentifier = identityVersions.rowsWhere("identifier", identifier);
    const heldVersions: IdentityVersionData[] = [];
    for (const { data } of await reading.snapshot.rowsOf(ofIdentifier)) heldVersions.push(data);
    return heldVersions;
  };
  const personIdentifiedBy = async (identifier: Link<unknown>): Promise<Person | undefined> => {
    const current = currentAmong(await heldVersionsOf(identifier));
    if (current === undefined) return undefined;
    return {
      identifier,
      current: () => read(current.signedIdentity.link),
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
    honors: async (signature) =>
      isHonored(signature, await heldVersionsOf(signature.signedIdentity.identity.identifier), reading),
  };
}

// why: a root that signs one identity twice with a signer that signs with randomness makes two
// identity versions at one `at`, so the links of their signed identities break the tie.
function compareIdentityVersions(a: IdentityVersionData, b: IdentityVersionData): number {
  const [link, otherLink] = [a.signedIdentity.link, b.signedIdentity.link];
  return a.at !== b.at ? a.at - b.at : link < otherLink ? -1 : link > otherLink ? 1 : 0;
}
