import {
  type Collection,
  descending,
  heldBlobs,
  type Index,
  NamedFunction,
  type UniformCollection,
} from "@estoc/collection";
import { hasSigner, identityKit, type Signature, type SignedIdentityObject } from "@estoc/identity";
import { type Link, LinkValue, type Reader, readObjectFitting } from "@estoc/object";
import { type DataOf, link, schema, unixMilliseconds } from "@estoc/schema";
import type { Reading } from "@estoc/task";
import type { People, Person } from "./person.ts";

const { signedIdentities } = identityKit;

const identityVersionSchema = schema("Identity Version", {
  identifier: link(),
  at: unixMilliseconds(),
  signedIdentity: link(),
  identity: link(),
});

export type IdentityVersionData = DataOf<typeof identityVersionSchema>;

export const identityVersionsOfBlob = new NamedFunction(
  "ab3c3343-0af9-404f-86f9-e4f5b33e46df",
  "identity versions",
  identityVersionSchema,
  async function* ({ link }, reader) {
    const object = await readObjectFitting(reader, link, signedIdentities.schema);
    if (object !== undefined) yield identityVersionOf(await signedIdentities.verify(object, reader));
  },
);

export function identityVersionsOver(collection: Collection): Index<IdentityVersionData> {
  return collection.rowsOfFunction(identityVersionsOfBlob);
}

/**
 * why: over every blob held, as a store takes in identity versions from anyone it corresponds with;
 * one that its root signed gives a row whether or not a signature that carries it is honored.
 */
export const identityVersions = identityVersionsOver(heldBlobs);

export const currentIdentityVersions: UniformCollection<IdentityVersionData> = identityVersions
  .groupedBy("identifier")
  .rowsOfEachGroup((versions) =>
    versions
      // why: by the link of the signed identity after `at`, as `compareIdentityVersions` orders them, so
      // these and `peopleIn` take one version for the current one.
      .orderedBy(descending("at"), descending("signedIdentity"))
      .rowsWithin("index", 0, 1)
      .rowsTaking(identityVersionSchema)
      .fieldAt("identifier", "row", "identifier")
      .fieldAt("at", "row", "at")
      .fieldAt("signedIdentity", "row", "signedIdentity")
      .fieldAt("identity", "row", "identity")
      .rows(),
  );

export function identityVersionOf({ identity, link }: SignedIdentityObject): IdentityVersionData {
  return {
    identifier: new LinkValue(identity.identifier),
    at: identity.at,
    signedIdentity: new LinkValue(link),
    identity: new LinkValue(identity.link),
  };
}

function currentAmong(heldVersions: readonly IdentityVersionData[]): IdentityVersionData | undefined {
  return [...heldVersions].sort(compareIdentityVersions).at(-1);
}

export async function isHonored(
  { signedIdentity, key }: Signature,
  heldVersions: readonly IdentityVersionData[],
  reader: Reader,
): Promise<boolean> {
  const current = currentAmong(heldVersions);
  const isCarriedVersionHeld = heldVersions.some((version) => version.signedIdentity.link === signedIdentity.link);
  if (current === undefined || !isCarriedVersionHeld) return false;
  const { identity } = await signedIdentities.read(current.signedIdentity.link, reader);
  return hasSigner(identity, key);
}

export function peopleIn(reading: Reading): People {
  const read = (link: Link<unknown>) => signedIdentities.read(link, reading);
  const heldVersionsOf = async (identifier: Link<unknown>) => {
    const ofIdentifier = identityVersions.rowsWhere("identifier", new LinkValue(identifier));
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
