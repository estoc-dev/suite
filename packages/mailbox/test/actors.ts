import { identityKit, type SignedIdentityObject, type Signer } from "@estoc/identity";
import type { Actor } from "@estoc/people";

/** An actor that signs by `signedIdentity` whatever a task holds, as a device that takes in no identity version. */
export const actorCarrying = (by: Signer, signedIdentity: SignedIdentityObject): Actor => ({
  identifier: signedIdentity.identity.identifier,
  sign: (object) => identityKit.signatures.sign(object, by, signedIdentity),
});
