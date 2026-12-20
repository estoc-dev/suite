import { identityKit, type Signature, type Signer } from "@estoc/identity";
import type { Link, SchemaObject } from "@estoc/object";
import type { NamedFunction } from "@estoc/query";
import type { Reading } from "@estoc/task";
import { identityVersionsOfObject, peopleIn } from "./identity-versions.ts";
import type { SeenIdentityVersions } from "./person.ts";
import { verifiedSignaturesOfObject } from "./verified-signatures.ts";

export { honoredSignaturesAmong } from "./honored-signatures.ts";
export {
  type IdentityVersionData,
  identityVersionSchema,
  identityVersions,
  identityVersionsOver,
  peopleIn,
} from "./identity-versions.ts";
export type { People, Person, SeenIdentityVersions } from "./person.ts";
export { ReceiveIdentityVersionTask } from "./receive-identity-version-task.ts";
export { signaturesHonoredAsOfArrivalAmong } from "./signatures-honored-as-of-arrival.ts";
export {
  type SchemaWithVerifiedSignature,
  type VerifiedSignatureData,
  verifiedSignatureSchema,
  verifiedSignaturesOf,
  verifiedSignaturesOver,
} from "./verified-signatures.ts";

/** must: the function table of a queryable that reads the rows declared here holds each of these. */
export const peopleFunctions: readonly NamedFunction<SchemaObject>[] = [
  identityVersionsOfObject,
  verifiedSignaturesOfObject,
];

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
