import { identityKit, type Signature, type SignedIdentityObject, type Signer } from "@estoc/identity";
import type { Link, ValueMap } from "@estoc/object";
import { type NamedFunction, type Reading, receiveBundle, type TaskOutcome } from "@estoc/store";
import { honoredSignaturesOfIdentifier } from "./honored-signatures.ts";
import { countingIdentityVersionsOfRoot, identityVersionsOfBlob, peopleIn } from "./identity-versions.ts";
import type { SeenIdentityVersions } from "./person.ts";
import {
  rowsWithArrivalOfObject,
  signaturesHonoredAsOfArrivalOfIdentifier,
} from "./signatures-honored-as-of-arrival.ts";
import { verifiedSignaturesOfBlob } from "./verified-signatures.ts";

export { honoredSignaturesAmong } from "./honored-signatures.ts";
export {
  type CountingIdentityVersionData,
  countingIdentityVersions,
  type IdentityVersionData,
  identityVersions,
  identityVersionsOver,
  peopleIn,
} from "./identity-versions.ts";
export type { People, Person, SeenIdentityVersions } from "./person.ts";
export { signaturesHonoredAsOfArrivalAmong } from "./signatures-honored-as-of-arrival.ts";
export { type VerifiedSignatureData, verifiedSignaturesOf, verifiedSignaturesOver } from "./verified-signatures.ts";

/** must: the function table of a store that reads the indexes made here holds each of these. */
export const peopleFunctions: readonly NamedFunction<ValueMap>[] = [
  identityVersionsOfBlob,
  countingIdentityVersionsOfRoot,
  verifiedSignaturesOfBlob,
  honoredSignaturesOfIdentifier,
  rowsWithArrivalOfObject,
  signaturesHonoredAsOfArrivalOfIdentifier,
];

/**
 * must: people answer by the identity versions a reading holds, so receive one that comes from
 * elsewhere in a task before the reading that asks the people for what goes by it, such as whether
 * a signature that carries it is honored.
 */
export async function receiveIdentityVersion(
  signedIdentity: SignedIdentityObject,
  reading: Reading,
): Promise<TaskOutcome<void>> {
  const bundle = { link: signedIdentity.link as Link<never>, blobs: () => signedIdentity.blobs };
  const { batch } = await receiveBundle({ bundle }, reading);
  return { output: undefined, batch };
}

export interface Actor {
  readonly identifier: Link<unknown>;
  /**
   * why: a function property and not a method, because TypeScript compares the parameters of a
   * method both ways. As a property, an actor that asks for more than a reading is refused where it
   * is assigned.
   */
  readonly sign: (object: { readonly link: Link<unknown> }, reading: Reading) => Promise<Signature>;
}

export function actorSigningWith(signer: Signer, identifier: Link<unknown>): Actor {
  return {
    identifier,
    sign: async (object, reading) => {
      const current = await peopleIn(reading).currentIdentityVersionOf(identifier);
      return identityKit.signatures.sign(object, signer, current);
    },
  };
}

export async function checkHonors(seenIdentityVersions: SeenIdentityVersions, signature: Signature): Promise<void> {
  if (await seenIdentityVersions.honors(signature)) return;
  const { key, signedIdentity } = signature;
  throw new Error(
    `the signature by ${key.link} is not honored by the identity versions of ${signedIdentity.identity.identifier}`,
  );
}
