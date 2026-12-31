import { identityKit } from "@estoc/identity";
import type { TaggedObject } from "@estoc/object";
import { type Actor, actorSigningWith } from "@estoc/people";
import type { Reading } from "@estoc/task";
import { signerFor } from "./signer.ts";

export async function actorFor(signedIdentity: TaggedObject, reading: Reading): Promise<Actor> {
  const { identifier } = (await identityKit.signedIdentities.read(signedIdentity)).identity;
  const signer = await signerFor(identifier, reading);
  if (signer === undefined) throw new Error(`the store records no Secret Key of ${identifier}`);
  return actorSigningWith(signer, identifier);
}
