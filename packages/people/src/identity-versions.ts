import { hasSigner, identityKit, type Signature, type SignedIdentityObject } from "@estoc/identity";
import { type Link, LinkValue, type Reader, readObjectFitting } from "@estoc/object";
import { type DataOf, link, optional, schema, unixMilliseconds } from "@estoc/schema";
import { type Arrivals, type Collection, heldBlobs, type Index, indexOver, NamedFunction } from "@estoc/store";
import type { People, Person } from "./person.ts";

const { signedIdentities } = identityKit;

/**
 * A root that signs one identity twice with a signer that signs with randomness makes two identity
 * versions at one `at`, told apart by the links of their signed identities.
 */
const identityVersionSchema = schema("Identity Version", {
  identifier: link(),
  at: unixMilliseconds(),
  signedIdentity: link(),
  lastCrisis: optional(link()),
});

export type IdentityVersionData = DataOf<typeof identityVersionSchema>;

export interface IdentityVersionRows {
  rowsOf(identifier: Link<unknown>): AsyncIterable<{ readonly data: IdentityVersionData }>;
}

export const identityVersionsOfBlob = new NamedFunction(
  "ab3c3343-0af9-404f-86f9-e4f5b33e46df",
  "identity versions",
  identityVersionSchema,
  async function* ({ link }, reader) {
    const object = await readObjectFitting(reader, link, signedIdentities.schema);
    if (object !== undefined) yield identityVersionOf(await signedIdentities.verify(object, reader));
  },
);

/**
 * A row of each Signed Identity among the blobs that `collection` gives, where it and each identity
 * version it follows verify. One that does not verify fails. A blob that names the schema of a
 * Signed Identity and does not fit it is not one, and gives no row.
 */
export function identityVersionsOver(collection: Collection): Index<IdentityVersionData> {
  return indexOver(collection, identityVersionsOfBlob);
}

/**
 * A store takes in identity versions from anyone it corresponds with. One that its root signed
 * gives a row whether or not a signature that carries it is honored.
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

/**
 * `rows` hold those that each identity version follows, as an index over the blobs of a store
 * does, since the store holds the closure of each.
 */
export function peopleSeenIn(rows: IdentityVersionRows, reader: Reader): People {
  const read = (link: Link<unknown>) => signedIdentities.read(link, reader);
  const versionsOf = async (identifier: Link<unknown>) => {
    const seen: IdentityVersionData[] = [];
    for await (const { data } of rows.rowsOf(identifier)) seen.push(data);
    return seen.sort(compareIdentityVersions);
  };
  const personIdentifiedBy = async (identifier: Link<unknown>): Promise<Person | undefined> => {
    const countingVersions = countingVersionsAmong(await versionsOf(identifier));
    const current = countingVersions.at(-1);
    if (current === undefined) return undefined;
    return {
      identifier,
      identityVersions: () => Promise.all(countingVersions.map(read)),
      current: () => read(current),
      hasSigned: (signature) => signature.signedIdentity.identity.identifier === identifier,
    };
  };
  const honors = async (signature: Signature, arrivals?: Arrivals) => {
    const { signedIdentity, key } = signature;
    const seen = await versionsOf(signedIdentity.identity.identifier);
    const countingVersions = countingVersionsAmong(seen);
    let countingVersionsThen = countingVersions;
    const at = await arrivals?.atOf(signature.link);
    if (arrivals !== undefined && at !== undefined) {
      const heldThen: IdentityVersionData[] = [];
      for (const row of seen) {
        const heldSince = await arrivals.atOf(row.signedIdentity.link);
        if (heldSince === undefined || heldSince <= at) heldThen.push(row);
      }
      countingVersionsThen = countingVersionsAmong(heldThen);
    }
    const currentThen = countingVersionsThen.at(-1);
    return (
      countingVersions.includes(signedIdentity.link) &&
      currentThen !== undefined &&
      hasSigner((await read(currentThen)).identity, key)
    );
  };
  return {
    personIdentifiedBy,
    currentIdentityVersionOf: async (identifier) => {
      const person = await personIdentifiedBy(identifier);
      if (person === undefined) throw new Error(`the reader holds no identity version of ${identifier}`);
      return person.current();
    },
    honors: (signature) => honors(signature),
    asOfArrival: (arrivals) => ({ honors: (signature) => honors(signature, arrivals) }),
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

function countingVersionsAmong(ordered: readonly IdentityVersionData[]): Link<unknown>[] {
  let countingVersions: Link<unknown>[] = [];
  let cut: Link<unknown> | undefined;
  for (const { signedIdentity, lastCrisis } of ordered) {
    const link = signedIdentity.link;
    if (link === lastCrisis?.link) [cut, countingVersions] = [link, [link]];
    else if (lastCrisis?.link === cut) countingVersions.push(link);
  }
  return countingVersions;
}

function compareIdentityVersions(a: IdentityVersionData, b: IdentityVersionData): number {
  const [link, otherLink] = [a.signedIdentity.link, b.signedIdentity.link];
  return a.at !== b.at ? a.at - b.at : link < otherLink ? -1 : link > otherLink ? 1 : 0;
}
