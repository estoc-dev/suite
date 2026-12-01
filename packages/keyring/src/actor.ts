import { type Actor, identityKit } from "@estoc/identity";
import type { Link } from "@estoc/object";
import { peopleView } from "@estoc/people";
import { type Store, view } from "@estoc/store";
import { Keyring } from "./keyring.ts";

const { secretKeys, signatures, signedIdentities } = identityKit;

/**
 * The key is chosen once, among those of the identity version that is current when the actor is
 * made: its root, then its agents in the order listed. The actor does not sign while the current
 * identity version leaves that key out.
 */
export async function actorFor(signedIdentity: Link<unknown>, store: Store): Promise<Actor> {
  const { identifier } = (await signedIdentities.read(signedIdentity, store)).identity;
  const current = async () => (await view(store, peopleView)).currentIdentityVersionOf(identifier);
  const { identity, link } = await current();
  const keyring = new Keyring(store, secretKeys);
  for (const key of [identity.root, ...identity.agents]) {
    const signer = await keyring.signerFor(key.link);
    if (signer !== undefined) return signatures.actor(signer, identifier, current);
  }
  throw new Error(`the store records no Secret Key of a key that ${link} lists`);
}
