import { identityKit, type Signature, type SignedIdentityObject, type Signer } from "@estoc/identity";
import type { Keyring } from "@estoc/keyring";
import { type Bytes, blobsOf, type EncodedObject, type Link, LinkValue } from "@estoc/object";
import { type Actor, actorSigningWith, honoredSignaturesAmong, peopleIn, verifiedSignaturesOver } from "@estoc/people";
import { recordedWrittenObjects, type Task, type Tasks, writtenObjectsOf } from "@estoc/store";
import { recordedIdentityVersions } from "./recorded-identity-versions.ts";

const { publish, signatures } = identityKit;

const honoredRecordedSignatures = honoredSignaturesAmong(
  verifiedSignaturesOver(recordedWrittenObjects.linksAt("object")),
);

/**
 * It records what it signs, which is how a service tells its own signatures from ones that only
 * came to its store.
 */
class Notary {
  readonly #actor: Actor;

  constructor(actor: Actor) {
    this.#actor = actor;
  }

  get identifier(): Link<unknown> {
    return this.#actor.identifier;
  }

  /** `blobs` hold what the closure of `object` takes besides the object and its schema. */
  async sign(object: EncodedObject, task: Task, blobs: readonly Bytes<unknown>[] = []): Promise<Signature> {
    const signature = await this.#actor.sign(object, task);
    await write(signature, task, [...blobsOf(object), ...blobs]);
    return signature;
  }

  async renew(link: Link<unknown>, task: Task): Promise<Link<unknown>> {
    const { object } = await signatures.read(link, task);
    const honoredOverObject = honoredRecordedSignatures.rowsWhere("object", new LinkValue(object));
    const honoredLinks: Link<unknown>[] = [];
    for await (const { data } of honoredOverObject.boundTo(task.snapshot).orderedBy("signature"))
      honoredLinks.push(data.signature.link);
    if (honoredLinks.includes(link)) return link;
    const [honoredLink] = honoredLinks;
    if (honoredLink !== undefined) return honoredLink;
    const renewedSignature = await this.#actor.sign({ link: object }, task);
    await write(renewedSignature, task);
    return renewedSignature.link;
  }
}

export type { Notary };

async function write(signature: Signature, task: Task, blobs: readonly Bytes<unknown>[] = []): Promise<void> {
  await task.write({ roots: [signature.link], blobs: [...signature.blobs, ...blobs] });
  await task.record(writtenObjectsOf([signature.link], task.at));
}

/**
 * Signs the first identity version of `root` unless the store holds one, and records the current
 * one, so that a notary loaded in a later task signs as that identity.
 */
export function setUpNotary(
  keyring: Pick<Keyring, "signerFor">,
  root: Link<unknown>,
  tasks: Tasks,
): Promise<SignedIdentityObject> {
  return tasks.run(async (task) => {
    const person = await peopleIn(task).personIdentifiedBy(root);
    const signedIdentity =
      (await person?.current()) ?? (await publish(await rootSigner(keyring, root, task), { at: task.at }));
    await task.write({ roots: [signedIdentity.link], blobs: signedIdentity.blobs });
    await task.record(writtenObjectsOf([signedIdentity.link], task.at));
    return signedIdentity;
  });
}

export async function loadNotary(keyring: Pick<Keyring, "signerFor">, task: Task): Promise<Notary> {
  const identifiers = new Set<Link<unknown>>();
  for await (const { data } of recordedIdentityVersions.boundTo(task.snapshot)) identifiers.add(data.identifier.link);
  const [identifier] = identifiers;
  if (identifier === undefined || identifiers.size > 1)
    throw new Error(`the store records identity versions of ${identifiers.size} identities, where a service takes one`);
  return new Notary(actorSigningWith(await rootSigner(keyring, identifier, task), identifier));
}

/**
 * The root is the one key that each identity version lists, so a version that the store takes in
 * while the service runs still lists the key that a notary signs by.
 */
async function rootSigner(keyring: Pick<Keyring, "signerFor">, root: Link<unknown>, task: Task): Promise<Signer> {
  const signer = await keyring.signerFor(root, task);
  if (signer === undefined) throw new Error(`the keyring does not hold the Secret Key of ${root}`);
  return signer;
}
