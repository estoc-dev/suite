import { identityKit, type Signature, type SignedIdentityObject, type Signer } from "@estoc/identity";
import type { Link, ValueMap } from "@estoc/object";
import { type NamedFunction, receiveBundle, type Task } from "@estoc/store";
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

/** What a store runs to read the indexes made here: its table holds each of them. */
export const peopleFunctions: readonly NamedFunction<ValueMap>[] = [
  identityVersionsOfBlob,
  countingIdentityVersionsOfRoot,
  verifiedSignaturesOfBlob,
  honoredSignaturesOfIdentifier,
  rowsWithArrivalOfObject,
  signaturesHonoredAsOfArrivalOfIdentifier,
];

/**
 * People answer by the identity versions a store holds, so one that comes from elsewhere is
 * received in a task before the one that asks the people for what goes by it, such as whether a
 * signature that carries it is honored.
 */
export async function receiveIdentityVersion(signedIdentity: SignedIdentityObject, task: Task): Promise<void> {
  await receiveBundle({ link: signedIdentity.link as Link<never>, blobs: () => signedIdentity.blobs }, task);
}

export interface Actor {
  readonly identifier: Link<unknown>;
  /** The signature carries the identity version of `identifier` that is current in `task`. */
  sign(object: { readonly link: Link<unknown> }, task: Task): Promise<Signature>;
}

export function actorSigningWith(signer: Signer, identifier: Link<unknown>): Actor {
  return {
    identifier,
    sign: async (object, task) => {
      const current = await peopleIn(task).currentIdentityVersionOf(identifier);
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
