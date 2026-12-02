import { identityKit, type Signature, type SignedIdentityObject, type Signer } from "@estoc/identity";
import { type Link, LinkValue, type ValueMap } from "@estoc/object";
import { type NamedFunction, receiveBundle, type Task, type View } from "@estoc/store";
import {
  type IdentityVersionData,
  identityVersions,
  identityVersionsOfBlob,
  peopleSeenIn,
} from "./identity-versions.ts";
import type { People, SeenIdentityVersions } from "./person.ts";
import { verifiedSignaturesOfBlob } from "./verified-signatures.ts";

export { type IdentityVersionData, identityVersions, identityVersionsOver } from "./identity-versions.ts";
export type { People, Person, SeenIdentityVersions } from "./person.ts";
export { type VerifiedSignatureData, verifiedSignaturesOf, verifiedSignaturesOver } from "./verified-signatures.ts";

/** What a store runs to read the indexes made here: its table holds each of them. */
export const peopleFunctions: readonly NamedFunction<ValueMap>[] = [identityVersionsOfBlob, verifiedSignaturesOfBlob];

export const peopleView: View<IdentityVersionData, People> = {
  index: identityVersions,
  read: (rows, reader) =>
    peopleSeenIn({ rowsOf: (identifier) => rows.rowsWhere("identifier", new LinkValue(identifier)) }, reader),
};

/**
 * People answer by the identity versions a store holds, so one that comes from elsewhere is
 * received in a task before the one that views the people for what goes by it, such as whether a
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
      const people = await task.view(peopleView);
      return identityKit.signatures.sign(object, signer, await people.currentIdentityVersionOf(identifier));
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
