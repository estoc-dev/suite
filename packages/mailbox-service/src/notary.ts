import type { Signature, Signer } from "@estoc/identity";
import type { Keyring } from "@estoc/keyring";
import type { Bytes, EncodedObject, Link } from "@estoc/object";
import { type Actor, actorSigningWith } from "@estoc/people";
import type { Reading, Task } from "@estoc/store";
import { recordedIdentityVersions } from "./recorded-identity-versions.ts";
import { RenewSignatureTask } from "./renew-signature-task.ts";
import { SignTask } from "./sign-task.ts";

/**
 * why: a signature that a task of its makes comes with the batch that records it as written, which is
 * how a service tells its own signatures from ones that only came to its store.
 */
class Notary {
  readonly #actor: Actor;

  constructor(actor: Actor) {
    this.#actor = actor;
  }

  get identifier(): Link<unknown> {
    return this.#actor.identifier;
  }

  signTask(object: EncodedObject, blobs: readonly Bytes<unknown>[] = []): Task<Signature> {
    return new SignTask(this.#actor, object, blobs);
  }

  renewSignatureTask(signature: Link<unknown>): Task<Link<unknown>> {
    return new RenewSignatureTask(this.#actor, signature);
  }
}

export type { Notary };

export async function loadNotary(keyring: Pick<Keyring, "signerFor">, reading: Reading): Promise<Notary> {
  const identifiers = new Set<Link<unknown>>();
  for await (const { data } of recordedIdentityVersions.boundTo(reading.snapshot))
    identifiers.add(data.identifier.link);
  const [identifier] = identifiers;
  if (identifier === undefined || identifiers.size > 1)
    throw new Error(`the store records identity versions of ${identifiers.size} identities, where a service takes one`);
  return new Notary(actorSigningWith(await rootSigner(keyring, identifier, reading), identifier));
}

/**
 * why: the root is the one key that each identity version lists, so a version that the store takes in
 * while the service runs still lists the key that a notary signs by.
 */
export async function rootSigner(
  keyring: Pick<Keyring, "signerFor">,
  root: Link<unknown>,
  reading: Reading,
): Promise<Signer> {
  const signer = await keyring.signerFor(root, reading);
  if (signer === undefined) throw new Error(`the keyring does not hold the Secret Key of ${root}`);
  return signer;
}
