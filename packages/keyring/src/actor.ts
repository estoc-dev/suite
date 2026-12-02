import { identityKit } from "@estoc/identity";
import type { Link } from "@estoc/object";
import { type Actor, peopleView } from "@estoc/people";
import type { Task } from "@estoc/store";
import { Keyring } from "./keyring.ts";

const { secretKeys, signatures, signedIdentities } = identityKit;

/**
 * - The actor signs for the identifier of `signedIdentity`, and is made only where it would sign
 *   in `task`.
 * - The key is chosen at each signature, among those of the identity version that is current in
 *   the task it signs in: its root, then its agents in the order listed, the first whose Secret Key
 *   the snapshot of that task records.
 */
export async function actorFor(signedIdentity: Link<unknown>, task: Task): Promise<Actor> {
  const { identifier } = (await signedIdentities.read(signedIdentity, task)).identity;
  const keyring = new Keyring(secretKeys);
  const signingIn = async (signingTask: Task) => {
    const current = await (await signingTask.view(peopleView)).currentIdentityVersionOf(identifier);
    for (const key of [current.identity.root, ...current.identity.agents]) {
      const signer = await keyring.signerFor(key.link, signingTask);
      if (signer !== undefined) return { signer, current };
    }
    throw new Error(`the store records no Secret Key of a key that ${current.link} lists`);
  };
  await signingIn(task);
  return {
    identifier,
    sign: async (object, signingTask) => {
      const { signer, current } = await signingIn(signingTask);
      return signatures.sign(object, signer, current);
    },
  };
}
