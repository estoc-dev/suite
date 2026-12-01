import { identityKit, type Signature } from "@estoc/identity";
import { type Link, LinkValue, type ValueMap } from "@estoc/object";
import type { NamedFunction, View } from "@estoc/store";
import {
  type IdentityVersionData,
  identityVersions,
  identityVersionsOfBlob,
  peopleSeenIn,
} from "./identity-versions.ts";
import type { People, Person, SeenIdentityVersions } from "./person.ts";
import { verifiedSignaturesOfBlob } from "./verified-signatures.ts";

export { type IdentityVersionData, identityVersions, identityVersionsOver } from "./identity-versions.ts";
export type { People, Person, SeenIdentityVersions } from "./person.ts";
export { type VerifiedSignatureData, verifiedSignaturesOf, verifiedSignaturesOver } from "./verified-signatures.ts";

/** What a store runs to read the indexes made here: its table holds each of them. */
export const peopleFunctions: readonly NamedFunction<ValueMap>[] = [identityVersionsOfBlob, verifiedSignaturesOfBlob];

export interface StorePeople extends People {
  personIdentifiedBy(identifier: Link<unknown>): Promise<Person | undefined>;
}

export const peopleView: View<IdentityVersionData, StorePeople> = {
  index: identityVersions,
  read: (rows, reader) => {
    const rowsOf = (identifier: Link<unknown>) => rows.rowsWhere("identifier", new LinkValue(identifier));
    const people = peopleSeenIn({ rowsOf }, reader);
    return {
      ...people,
      personIdentifiedBy: async (identifier) => {
        for await (const { data } of rowsOf(identifier).orderedBy("at", "signedIdentity")) {
          return people.personOf(await identityKit.signedIdentities.read(data.signedIdentity.link, reader));
        }
        return undefined;
      },
    };
  },
};

export async function checkHonors(seenIdentityVersions: SeenIdentityVersions, signature: Signature): Promise<void> {
  if (await seenIdentityVersions.honors(signature)) return;
  const { key, signedIdentity } = signature;
  throw new Error(
    `the signature by ${key.link} is not honored by the identity versions of ${signedIdentity.identity.identifier}`,
  );
}
