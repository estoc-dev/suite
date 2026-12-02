import { identityKit } from "@estoc/identity";
import type { Link } from "@estoc/object";
import { type Actor, peopleIn } from "@estoc/people";
import type { Reading } from "@estoc/store";
import { Keyring } from "./keyring.ts";

const { secretKeys, signatures, signedIdentities } = identityKit;

export async function actorFor(signedIdentity: Link<unknown>, reading: Reading): Promise<Actor> {
  const { identifier } = (await signedIdentities.read(signedIdentity, reading)).identity;
  const keyring = new Keyring(secretKeys);
  const signingIn = async (signingReading: Reading) => {
    const current = await peopleIn(signingReading).currentIdentityVersionOf(identifier);
    for (const key of [current.identity.root, ...current.identity.agents]) {
      const signer = await keyring.signerFor(key.link, signingReading);
      if (signer !== undefined) return { signer, current };
    }
    throw new Error(`the store records no Secret Key of a key that ${current.link} lists`);
  };
  await signingIn(reading);
  return {
    identifier,
    sign: async (object, signingReading) => {
      const { signer, current } = await signingIn(signingReading);
      return signatures.sign(object, signer, current);
    },
  };
}
