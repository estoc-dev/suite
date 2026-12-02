import { hasSigner, identityKit, type Signature, type SignedIdentityObject } from "@estoc/identity";
import { type Link, LinkValue, readObjectFitting } from "@estoc/object";
import { boolean, type DataOf, link, optional, schema, unixMilliseconds } from "@estoc/schema";
import {
  type Collection,
  heldBlobs,
  type Index,
  indexOver,
  NamedFunction,
  type Reading,
  readGroupOfRows,
} from "@estoc/store";
import type { People, Person } from "./person.ts";

const { signedIdentities } = identityKit;

const identityVersionSchema = schema("Identity Version", {
  identifier: link(),
  at: unixMilliseconds(),
  signedIdentity: link(),
  lastCrisis: optional(link()),
});

export type IdentityVersionData = DataOf<typeof identityVersionSchema>;

const countingIdentityVersionSchema = schema("Counting Identity Version", {
  identifier: link(),
  signedIdentity: link(),
  isCurrent: boolean(),
});

export type CountingIdentityVersionData = DataOf<typeof countingIdentityVersionSchema>;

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
  return indexOver(collection, identityVersionsOfBlob);
}

/**
 * why: over every blob held, as a store takes in identity versions from anyone it corresponds with;
 * one that its root signed gives a row whether or not a signature that carries it is honored.
 */
export const identityVersions = identityVersionsOver(heldBlobs);

export function identityVersionOf(signedIdentity: SignedIdentityObject): IdentityVersionData {
  const { identity, link } = signedIdentity;
  const lastCrisis = lastCrisisOf(signedIdentity);
  return {
    identifier: new LinkValue(identity.identifier),
    at: identity.at,
    signedIdentity: new LinkValue(link),
    ...(lastCrisis === undefined ? {} : { lastCrisis: new LinkValue(lastCrisis) }),
  };
}

export const countingIdentityVersionsOfRoot = new NamedFunction(
  "317dd76a-e20e-4fd7-906d-d27b71cd63b9",
  "counting identity versions of a root",
  countingIdentityVersionSchema,
  async function* ({ link }, reader) {
    const { rows } = await readGroupOfRows(reader, link, identityVersionSchema);
    const countingVersions = countingVersionsAmong(rows.map(({ data }) => data));
    for (const version of countingVersions) {
      const { identifier, signedIdentity } = version;
      yield { identifier, signedIdentity, isCurrent: version === countingVersions.at(-1) };
    }
  },
);

export const countingIdentityVersions: Index<CountingIdentityVersionData> = indexOver(
  identityVersions.groupedBy("identifier"),
  countingIdentityVersionsOfRoot,
);

export function currentAmong(countingVersions: readonly CountingIdentityVersionData[]): Link<unknown> | undefined {
  return countingVersions.find(({ isCurrent }) => isCurrent)?.signedIdentity.link;
}

export function isHonored(
  { signedIdentity, key }: Signature,
  countingVersions: readonly Pick<IdentityVersionData, "signedIdentity">[],
  current: SignedIdentityObject,
): boolean {
  const carriesCountingVersion = countingVersions.some(
    (version) => version.signedIdentity.link === signedIdentity.link,
  );
  return carriesCountingVersion && hasSigner(current.identity, key);
}

export function peopleIn(reading: Reading): People {
  const read = (link: Link<unknown>) => signedIdentities.read(link, reading);
  const countingVersionsOf = async (identifier: Link<unknown>) => {
    const ofIdentifier = countingIdentityVersions.rowsWhere("identifier", new LinkValue(identifier));
    const countingVersions: CountingIdentityVersionData[] = [];
    for await (const { data } of ofIdentifier.boundTo(reading.snapshot)) countingVersions.push(data);
    return countingVersions;
  };
  const personIdentifiedBy = async (identifier: Link<unknown>): Promise<Person | undefined> => {
    const current = currentAmong(await countingVersionsOf(identifier));
    if (current === undefined) return undefined;
    return {
      identifier,
      current: () => read(current),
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
    honors: async (signature) => {
      const countingVersions = await countingVersionsOf(signature.signedIdentity.identity.identifier);
      const current = currentAmong(countingVersions);
      return current !== undefined && isHonored(signature, countingVersions, await read(current));
    },
  };
}

function* chainOf(signedIdentity: SignedIdentityObject): Iterable<SignedIdentityObject> {
  for (let each: SignedIdentityObject | undefined = signedIdentity; each !== undefined; each = each.identity.prior) {
    yield each;
  }
}

function lastCrisisOf(signedIdentity: SignedIdentityObject): Link<unknown> | undefined {
  for (const each of chainOf(signedIdentity)) if (each.identity.isCrisis) return each.link;
  return undefined;
}

export function countingVersionsAmong(versions: readonly IdentityVersionData[]): IdentityVersionData[] {
  let countingVersions: IdentityVersionData[] = [];
  let cut: Link<unknown> | undefined;
  for (const version of [...versions].sort(compareIdentityVersions)) {
    const link = version.signedIdentity.link;
    if (link === version.lastCrisis?.link) [cut, countingVersions] = [link, [version]];
    else if (version.lastCrisis?.link === cut) countingVersions.push(version);
  }
  return countingVersions;
}

// why: a root that signs one identity twice with a signer that signs with randomness makes two
// identity versions at one `at`, so the links of their signed identities break the tie.
function compareIdentityVersions(a: IdentityVersionData, b: IdentityVersionData): number {
  const [link, otherLink] = [a.signedIdentity.link, b.signedIdentity.link];
  return a.at !== b.at ? a.at - b.at : link < otherLink ? -1 : link > otherLink ? 1 : 0;
}
